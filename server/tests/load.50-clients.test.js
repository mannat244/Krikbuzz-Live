import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { disconnectPrisma, prisma } from '../src/config/prisma.js';
import { createServerContext } from '../src/httpServer.js';
import { signToken } from '../src/services/authService.js';
import { onBallCommitted } from '../src/services/ballService.js';
import { createLlmService } from '../src/services/llmService.js';

const testPrefix = `m2-load-${Date.now()}`;
const createdUserIds = [];

let ctx;
let port;
let adminToken = '';

function connectClient(urlPath) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${urlPath}`);
    const client = { ws, seqs: [], timestamps: new Map() };

    const timer = setTimeout(() => reject(new Error('Client connect timeout')), 5000);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve(client);
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') {
        client.seqs.push(msg.seq);
        client.timestamps.set(msg.seq, Date.now());
      }
    });
  });
}

function waitForSeqOnClients(clients, targetSeq, timeoutMs = 1000) {
  return new Promise((resolve, reject) => {
    const check = () => clients.every((c) => c.timestamps.has(targetSeq));
    if (check()) {
      resolve();
      return;
    }

    const start = Date.now();
    const interval = setInterval(() => {
      if (check()) {
        clearInterval(interval);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(interval);
        const missing = clients.filter((c) => !c.timestamps.has(targetSeq)).length;
        reject(new Error(`Timed out waiting for seq=${targetSeq} (${missing} clients missing)`));
      }
    }, 10);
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
      name: 'M2 Load Admin',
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

describe('Load — 50 simultaneous WebSocket clients', () => {
  it('fans out 3 balls to all 50 clients in < 1000ms and replays 10 reconnecting clients with zero gaps', async () => {
    const clients = await Promise.all(
      Array.from({ length: 50 }, () => connectClient('/ws?matchId=demo'))
    );
    await new Promise((r) => setTimeout(r, 100));

    const matchBefore = await prisma.match.findUnique({ where: { id: 'demo' } });
    const baseSeq = matchBefore.lastSeq;
    const allLatencies = [];
    const commitTimestamps = new Map();

    const unsubscribe = onBallCommitted(({ ball }) => {
      commitTimestamps.set(ball.seq, Date.now());
    });

    try {
      // Emit 3 live balls and measure fan-out latency from commit -> all 50 clients receiving the ball.
      for (let i = 1; i <= 3; i += 1) {
        const targetSeq = baseSeq + i;

        const res = await request(ctx.app)
          .post('/api/matches/demo/simulate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({});
        expect(res.status).toBe(201);

        await waitForSeqOnClients(clients, targetSeq, 1000);
        const committedAt = commitTimestamps.get(targetSeq);

        for (const client of clients) {
          const receivedAt = client.timestamps.get(targetSeq);
          allLatencies.push(Math.max(0, receivedAt - committedAt));
        }
      }

      const sorted = [...allLatencies].sort((a, b) => a - b);
      const maxLatency = sorted[sorted.length - 1];
      const p95Latency = sorted[Math.floor(sorted.length * 0.95)];
      console.log(
        `[50-client load] fan-out max=${maxLatency}ms p95=${p95Latency}ms samples=${sorted.length}`
      );
      expect(maxLatency).toBeLessThan(1000);

      // Disconnect 10 clients
      const offlineClients = clients.slice(0, 10);
      const onlineClients = clients.slice(10);
      const offlineLastSeq = offlineClients[0].seqs[offlineClients[0].seqs.length - 1];

      await Promise.all(
        offlineClients.map(
          (c) =>
            new Promise((resolve) => {
              c.ws.once('close', resolve);
              c.ws.close();
            })
        )
      );

      // Simulate 2 balls while those 10 are offline (baseSeq+4, baseSeq+5)
      for (let i = 4; i <= 5; i += 1) {
        const res = await request(ctx.app)
          .post('/api/matches/demo/simulate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({});
        expect(res.status).toBe(201);
        await waitForSeqOnClients(onlineClients, baseSeq + i, 1000);
      }

      // Reconnect those 10 with ?since=<lastSeq>
      const reconnectedClients = await Promise.all(
        offlineClients.map(() => connectClient(`/ws?matchId=demo&since=${offlineLastSeq}`))
      );

      // Simulate 1 final live ball (baseSeq+6)
      const finalSeq = baseSeq + 6;
      const allCurrent = [...reconnectedClients, ...onlineClients];
      const finalRes = await request(ctx.app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      expect(finalRes.status).toBe(201);
      await waitForSeqOnClients(allCurrent, finalSeq, 2000);

      const expectedAll = [
        baseSeq + 1,
        baseSeq + 2,
        baseSeq + 3,
        baseSeq + 4,
        baseSeq + 5,
        baseSeq + 6,
      ];

      for (const c of onlineClients) {
        expect(c.seqs).toEqual(expectedAll);
      }
      for (let i = 0; i < reconnectedClients.length; i += 1) {
        const combined = [...offlineClients[i].seqs, ...reconnectedClients[i].seqs];
        expect(combined).toEqual(expectedAll);
      }

      await Promise.all(
        allCurrent.map(
          (c) =>
            new Promise((resolve) => {
              c.ws.once('close', resolve);
              c.ws.close();
            })
        )
      );
    } finally {
      unsubscribe();
    }
  }, 45000);
});
