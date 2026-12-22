import { WebSocket, WebSocketServer } from 'ws';
import { prisma } from '../config/prisma.js';
import { getBallsSince } from '../services/ballService.js';

const MAX_PENDING_QUEUE = 1000;

/**
 * Parse a non-negative integer query param strictly.
 * Returns null if invalid.
 */
function parseSinceParam(raw) {
  if (!/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return null;
  return parsed;
}

/**
 * Send a JSON error frame and close a WebSocket with code 1008.
 */
function closeWithError(ws, code, errorMessage, wsCloseCode = 1008) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'error', code, error: errorMessage }));
    ws.close(wsCloseCode, errorMessage);
  }
}

/**
 * Create the native WebSocket Hub attached to an existing Node HTTP server on /ws.
 * Implements the gapless Buffer -> Replay -> Dedupe -> Live state machine.
 * @param {{ server: import('node:http').Server, eventBus: object, heartbeatMs?: number }} options
 */
export function createWsHub({ server, eventBus, heartbeatMs = 30000 }) {
  const wss = new WebSocketServer({ noServer: true });
  /** @type {Map<string, Set<object>>} */
  const rooms = new Map();
  /** @type {Map<string, (raw: string) => void>} */
  const channelHandlers = new Map();

  function handleUpgrade(req, socket, head) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      socket.destroy();
      return;
    }

    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, url);
    });
  }

  server.on('upgrade', handleUpgrade);

  async function ensureRoomSubscription(matchId) {
    if (channelHandlers.has(matchId)) return;

    const channel = `match:${matchId}`;
    const handler = (raw) => {
      const clients = rooms.get(matchId);
      if (!clients || clients.size === 0) return;

      // Parse type and seq ONCE per broadcast (not per client).
      let type = null;
      let seq = null;
      try {
        const parsed = JSON.parse(raw);
        type = parsed?.type ?? null;
        seq = typeof parsed?.seq === 'number' ? parsed.seq : null;
      } catch {
        // Fallback: still broadcast raw message safely.
      }

      for (const client of clients) {
        if (client.state === 'replaying') {
          if (client.pendingQueue.length >= MAX_PENDING_QUEUE) {
            client.ws.close(1013, 'Replay buffer overflow');
            continue;
          }
          client.pendingQueue.push({ raw, type, seq });
          continue;
        }

        if (client.ws.readyState !== WebSocket.OPEN) continue;

        if (type === 'ball' && seq !== null && seq <= client.highestSentSeq) {
          continue;
        }

        client.ws.send(raw);
        if (type === 'ball' && seq !== null) {
          client.highestSentSeq = seq;
        }
      }
    };

    channelHandlers.set(matchId, handler);
    await eventBus.subscribe(channel, handler);
  }

  async function removeClient(client) {
    const clients = rooms.get(client.matchId);
    if (!clients) return;
    clients.delete(client);

    if (clients.size === 0) {
      rooms.delete(client.matchId);
      const handler = channelHandlers.get(client.matchId);
      if (handler) {
        channelHandlers.delete(client.matchId);
        await eventBus.unsubscribe(`match:${client.matchId}`, handler);
      }
    }
  }

  wss.on('connection', async (ws, _req, url) => {
    const matchId = (url.searchParams.get('matchId') || '').trim();
    const rawSince = url.searchParams.get('since');

    if (!matchId) {
      closeWithError(ws, 'MATCH_ID_REQUIRED', 'Query parameter matchId is required');
      return;
    }

    let sinceSeq = null;
    if (rawSince !== null) {
      sinceSeq = parseSinceParam(rawSince.trim());
      if (sinceSeq === null) {
        closeWithError(ws, 'INVALID_SINCE', 'Query parameter since must be a non-negative integer');
        return;
      }
    }

    let matchExists;
    try {
      matchExists = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
    } catch {
      closeWithError(ws, 'INTERNAL_ERROR', 'Failed to validate match', 1011);
      return;
    }

    if (!matchExists) {
      closeWithError(ws, 'MATCH_NOT_FOUND', `Match not found: ${matchId}`);
      return;
    }

    const client = {
      ws,
      matchId,
      state: sinceSeq !== null ? 'replaying' : 'live',
      pendingQueue: [],
      highestSentSeq: sinceSeq !== null ? sinceSeq : 0,
      isAlive: true,
    };

    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      client.pendingQueue.length = 0;
      removeClient(client).catch(() => {});
    };

    ws.on('pong', () => {
      client.isAlive = true;
    });
    ws.on('close', cleanup);
    ws.on('error', cleanup);

    // Step 1: Subscribe FIRST before querying DB so zero live events can slip through the gap.
    let clients = rooms.get(matchId);
    if (!clients) {
      clients = new Set();
      rooms.set(matchId, clients);
    }
    clients.add(client);

    try {
      await ensureRoomSubscription(matchId);
    } catch {
      cleanup();
      closeWithError(ws, 'SUBSCRIBE_FAILED', 'Failed to subscribe to match stream', 1011);
      return;
    }

    // Step 2: If since was provided, replay from DB while buffering live messages, then drain & dedupe.
    if (sinceSeq !== null) {
      try {
        const missedBalls = await getBallsSince(matchId, sinceSeq);
        if (closed || ws.readyState !== WebSocket.OPEN) {
          cleanup();
          return;
        }

        for (const ball of missedBalls) {
          ws.send(JSON.stringify(ball));
          if (ball.seq > client.highestSentSeq) {
            client.highestSentSeq = ball.seq;
          }
        }

        // Synchronously drain pendingQueue in FIFO order, deduplicating any ball <= highestSentSeq.
        for (const queued of client.pendingQueue) {
          if (ws.readyState !== WebSocket.OPEN) break;
          if (queued.type === 'ball' && queued.seq !== null && queued.seq <= client.highestSentSeq) {
            continue;
          }
          ws.send(queued.raw);
          if (queued.type === 'ball' && queued.seq !== null) {
            client.highestSentSeq = queued.seq;
          }
        }

        client.pendingQueue.length = 0;
        client.state = 'live';
      } catch {
        cleanup();
        closeWithError(ws, 'REPLAY_FAILED', 'Failed to replay missed balls', 1011);
      }
    }
  });

  // Periodic ping/pong heartbeat cleanup (.unref()'d so it never blocks process/test exit).
  const heartbeatInterval = setInterval(() => {
    for (const clients of rooms.values()) {
      for (const client of clients) {
        if (!client.isAlive) {
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, heartbeatMs);

  if (typeof heartbeatInterval.unref === 'function') {
    heartbeatInterval.unref();
  }

  async function close() {
    clearInterval(heartbeatInterval);
    server.off('upgrade', handleUpgrade);

    for (const client of wss.clients) {
      client.terminate();
    }

    await new Promise((resolve) => wss.close(() => resolve()));

    for (const [matchId, handler] of channelHandlers.entries()) {
      await eventBus.unsubscribe(`match:${matchId}`, handler).catch(() => {});
    }
    channelHandlers.clear();
    rooms.clear();
  }

  return {
    wss,
    close,
    getClientCount: (matchId) => rooms.get(matchId)?.size ?? 0,
  };
}
