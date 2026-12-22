import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { disconnectPrisma, prisma } from '../src/config/prisma.js';
import { createServerContext } from '../src/httpServer.js';
import { signToken } from '../src/services/authService.js';
import { onBallCommitted } from '../src/services/ballService.js';
import { createLlmService } from '../src/services/llmService.js';

const testPrefix = `m2-ws-${Date.now()}`;
const createdUserIds = [];

let ctx;
let port;
let adminToken = '';

function openWs(path) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    const timer = setTimeout(() => reject(new Error('WS open timeout')), 5000);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitForClose(ws) {
  return new Promise((resolve) => {
    ws.once('close', (code) => resolve(code));
  });
}

function waitForBallCount(ws, received, targetCount, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    if (received.length >= targetCount) {
      resolve(received);
      return;
    }
    const timer = setTimeout(
      () => reject(new Error(`Expected ${targetCount} balls, received ${received.length}`)),
      timeoutMs
    );
    const check = () => {
      if (received.length >= targetCount) {
        clearTimeout(timer);
        ws.off('message', check);
        resolve(received);
      }
    };
    ws.on('message', check);
  });
}

beforeAll(async () => {
  await prisma.$connect();

  ctx = createServerContext({
    startSimulator: false,
    redisUrl: '',
    llmService: createLlmService({ provider: 'mock' }),
  });
  await new Promise((resolve) => ctx.server.listen(0, '127.0.0.1', resolve));
  port = ctx.server.address().port;

  const adminUser = await prisma.user.create({
    data: {
      email: `${testPrefix}-admin@example.com`,
      name: 'M2 WS Admin',
      passwordHash: 'not-used',
      role: 'admin',
    },
  });
  createdUserIds.push(adminUser.id);
  adminToken = signToken(adminUser);
});

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await ctx.close();
  await disconnectPrisma();
});

describe('WebSocket — realtime & gapless reconnect replay', () => {
  it('delivers simulated live ball with type="ball" in under 1000ms after commit', async () => {
    const ws = await openWs('/ws?matchId=demo');
    const received = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') received.push({ msg, at: Date.now() });
    });

    let commitAt = 0;
    const unsubscribe = onBallCommitted(() => {
      commitAt = Date.now();
    });

    await new Promise((r) => setTimeout(r, 100));

    try {
      const simRes = await request(ctx.app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      expect(simRes.status).toBe(201);

      await waitForBallCount(ws, received, 1, 1000);
      const fanoutElapsed = received[0].at - commitAt;

      expect(received[0].msg.type).toBe('ball');
      expect(received[0].msg.seq).toBe(simRes.body.ball.seq);
      expect(fanoutElapsed).toBeLessThan(1000);
    } finally {
      unsubscribe();
      ws.close();
      await waitForClose(ws);
    }
  }, 15000);

  it('closes with code 1008 for unknown matchId or invalid since', async () => {
    const badMatch = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=unknown-xyz`);
    const badMatchCode = await waitForClose(badMatch);
    expect(badMatchCode).toBe(1008);

    const badSince = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=-5`);
    const badSinceCode = await waitForClose(badSince);
    expect(badSinceCode).toBe(1008);
  });

  it('replays missed balls and seamlessly merges concurrent live balls with zero gaps or duplicates', async () => {
    // 1. Get baseline seq S
    const matchBefore = await prisma.match.findUnique({ where: { id: 'demo' } });
    const baseSeq = matchBefore.lastSeq;

    // 2. Simulate 3 balls while client is offline (S+1, S+2, S+3)
    const offlineSim = await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ count: 3 });
    expect(offlineSim.status).toBe(201);

    // 3. Reconnect with since=S AND concurrently trigger S+4 and S+5 via fetch (fires immediately!)
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${baseSeq}`);
    const receivedSeqs = [];

    const waitAllFive = new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(`Replay timed out; received ${receivedSeqs.length}/5: [${receivedSeqs}]`)
          ),
        15000
      );
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball') {
          receivedSeqs.push(msg.seq);
          if (receivedSeqs.length >= 5) {
            clearTimeout(timer);
            resolve();
          }
        }
      });
    });

    const concurrentSimPromise = fetch(`http://127.0.0.1:${port}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ count: 2 }),
    });

    await waitAllFive;
    const concurrentRes = await concurrentSimPromise;
    expect(concurrentRes.status).toBe(201);

    // Give a brief window to catch any accidental duplicate frames
    await new Promise((r) => setTimeout(r, 150));

    const expected = [baseSeq + 1, baseSeq + 2, baseSeq + 3, baseSeq + 4, baseSeq + 5];
    expect(receivedSeqs).toEqual(expected);

    ws.close();
    await waitForClose(ws);
  }, 25000);
});
