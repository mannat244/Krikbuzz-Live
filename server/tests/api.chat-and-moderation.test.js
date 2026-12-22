import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { disconnectPrisma, prisma } from '../src/config/prisma.js';
import { createServerContext } from '../src/httpServer.js';
import { signToken } from '../src/services/authService.js';
import { createLlmService } from '../src/services/llmService.js';

const ts = Date.now();
const testMatchId = `m3-chat-${ts}`;
const createdUserIds = [];

let ctx;
let port;
let fanToken = '';
let rateLimitFanToken = '';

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

beforeAll(async () => {
  await prisma.$connect();

  ctx = createServerContext({
    startSimulator: false,
    redisUrl: '',
    llmService: createLlmService({ provider: 'mock' }),
  });
  await new Promise((r) => ctx.server.listen(0, '127.0.0.1', r));
  port = ctx.server.address().port;

  await prisma.match.create({
    data: {
      id: testMatchId,
      title: 'Test Chat Match',
      teamA: 'IND',
      teamB: 'AUS',
      teamAFull: 'India XI',
      teamBFull: 'Australia XI',
      venue: 'Test Ground',
      format: 'T20',
      oversPerInnings: 20,
      status: 'live',
      currentInnings: 1,
      battingTeam: 'IND',
      bowlingTeam: 'AUS',
      lastSeq: 0,
      cycleNumber: 1,
    },
  });

  const [fan, rateFan] = await Promise.all([
    prisma.user.create({
      data: { email: `m3c-${ts}-fan@example.com`, name: 'Chatter One', passwordHash: 'x', role: 'fan' },
    }),
    prisma.user.create({
      data: { email: `m3c-${ts}-rate@example.com`, name: 'Rate Tester', passwordHash: 'x', role: 'fan' },
    }),
  ]);

  createdUserIds.push(fan.id, rateFan.id);
  fanToken = signToken(fan);
  rateLimitFanToken = signToken(rateFan);
});

afterAll(async () => {
  await prisma.match.deleteMany({ where: { id: testMatchId } });
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await ctx.close();
  await disconnectPrisma();
});

describe('M5 — fan chat, moderation (422) & rate limit (429)', () => {
  it('rejects unauthenticated (401) and empty text (400)', async () => {
    const noAuth = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/chat`)
      .send({ text: 'Hello' });
    expect(noAuth.status).toBe(401);

    const empty = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/chat`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: '   ' });
    expect(empty.status).toBe(400);
  });

  it('persists and broadcasts valid chat, and blocks both prefilter and LLM abuse with 422', async () => {
    const ws = await openWs(`/ws?matchId=${testMatchId}`);
    const received = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'chat') received.push(msg);
    });

    const okRes = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/chat`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'What a shot! Come on India!' });

    expect(okRes.status).toBe(201);
    expect(okRes.body.message.text).toBe('What a shot! Come on India!');

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Chat WS timeout')), 2000);
      const check = () => {
        if (received.length >= 1) {
          clearTimeout(timer);
          resolve();
        } else {
          setTimeout(check, 20);
        }
      };
      check();
    });
    expect(received[0].type).toBe('chat');
    expect(received[0].text).toBe('What a shot! Come on India!');

    // Layer A deterministic prefilter block
    const prefilterAbuse = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/chat`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'go die right now' });
    expect(prefilterAbuse.status).toBe(422);

    // Layer B LLM classifier block (no prefilter regex match, caught by mock LLM)
    const llmAbuse = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/chat`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'You are a total idiot and loser' });
    expect(llmAbuse.status).toBe(422);

    // Wait briefly and verify blocked messages were NOT persisted or broadcast
    await new Promise((r) => setTimeout(r, 100));
    expect(received.length).toBe(1);

    const historyRes = await request(ctx.app).get(`/api/matches/${testMatchId}/chat`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.messages.length).toBe(1);

    ws.close();
    await new Promise((r) => ws.once('close', r));
  }, 20000);

  it('enforces sliding-window rate limit: 5 messages allowed, 6th returns 429 with Retry-After', async () => {
    for (let i = 1; i <= 5; i += 1) {
      const res = await request(ctx.app)
        .post(`/api/matches/${testMatchId}/chat`)
        .set('Authorization', `Bearer ${rateLimitFanToken}`)
        .send({ text: `Cheer message #${i}` });
      expect(res.status).toBe(201);
    }

    const sixth = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/chat`)
      .set('Authorization', `Bearer ${rateLimitFanToken}`)
      .send({ text: 'Message #6 should be throttled' });

    expect(sixth.status).toBe(429);
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  }, 20000);
});
