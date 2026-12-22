import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { disconnectPrisma, prisma } from '../src/config/prisma.js';
import { createServerContext } from '../src/httpServer.js';
import { signToken } from '../src/services/authService.js';
import { createLlmService } from '../src/services/llmService.js';

const ts = Date.now();
const testMatchId = `m3-pred-${ts}`;
const createdUserIds = [];

let ctx;
let port;
let adminToken = '';
let fanAToken = '';
let fanBToken = '';
let fanCToken = '';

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
      title: 'Test Prediction Match',
      teamA: 'IND',
      teamB: 'AUS',
      teamAFull: 'India XI',
      teamBFull: 'Australia XI',
      venue: 'Test Ground',
      format: 'T20',
      oversPerInnings: 4,
      status: 'live',
      currentInnings: 1,
      battingTeam: 'IND',
      bowlingTeam: 'AUS',
      lastSeq: 0,
      cycleNumber: 1,
    },
  });

  const [admin, fanA, fanB, fanC] = await Promise.all([
    prisma.user.create({
      data: { email: `m3p-${ts}-admin@example.com`, name: 'Admin', passwordHash: 'x', role: 'admin' },
    }),
    prisma.user.create({
      data: { email: `m3p-${ts}-a@example.com`, name: 'Alpha Fan', passwordHash: 'x', role: 'fan' },
    }),
    prisma.user.create({
      data: { email: `m3p-${ts}-b@example.com`, name: 'Beta Fan', passwordHash: 'x', role: 'fan' },
    }),
    prisma.user.create({
      data: { email: `m3p-${ts}-c@example.com`, name: 'Gamma Fan', passwordHash: 'x', role: 'fan' },
    }),
  ]);

  createdUserIds.push(admin.id, fanA.id, fanB.id, fanC.id);
  adminToken = signToken(admin);
  fanAToken = signToken(fanA);
  fanBToken = signToken(fanB);
  fanCToken = signToken(fanC);
});

afterAll(async () => {
  await prisma.match.deleteMany({ where: { id: testMatchId } });
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await ctx.close();
  await disconnectPrisma();
});

describe('M4 — predictions & live leaderboard', () => {
  it('validates auth (401) and body (400)', async () => {
    const noAuth = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(noAuth.status).toBe(401);

    const badBucket = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .set('Authorization', `Bearer ${fanAToken}`)
      .send({ innings: 1, over: 1, bucket: '0-4' });
    expect(badBucket.status).toBe(400);

    const badOver = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .set('Authorization', `Bearer ${fanAToken}`)
      .send({ innings: 1, over: 99, bucket: '6-10' });
    expect(badOver.status).toBe(400);
  });

  it('allows multiple fans to predict unstarted over, prevents duplicates (even concurrent), locks after first ball, and auto-scores with WS broadcast', async () => {
    // fanA (6-10 -> exact for 8 runs), fanB (0-5 -> adjacent), fanC (11+ -> adjacent)
    const [rA, rB, rC] = await Promise.all([
      request(ctx.app)
        .post(`/api/matches/${testMatchId}/predictions`)
        .set('Authorization', `Bearer ${fanAToken}`)
        .send({ innings: 1, over: 1, bucket: '6-10' }),
      request(ctx.app)
        .post(`/api/matches/${testMatchId}/predictions`)
        .set('Authorization', `Bearer ${fanBToken}`)
        .send({ innings: 1, over: 1, bucket: '0-5' }),
      request(ctx.app)
        .post(`/api/matches/${testMatchId}/predictions`)
        .set('Authorization', `Bearer ${fanCToken}`)
        .send({ innings: 1, over: 1, bucket: '11+' }),
    ]);

    expect(rA.status).toBe(201);
    expect(rA.body.prediction.bucket).toBe('6-10');
    expect(rB.status).toBe(201);
    expect(rC.status).toBe(201);

    // Concurrent duplicate submission for over 2 by fanA -> exactly one 201 and one 409
    const dupResults = await Promise.all([
      request(ctx.app)
        .post(`/api/matches/${testMatchId}/predictions`)
        .set('Authorization', `Bearer ${fanAToken}`)
        .send({ innings: 1, over: 2, bucket: '11+' }),
      request(ctx.app)
        .post(`/api/matches/${testMatchId}/predictions`)
        .set('Authorization', `Bearer ${fanAToken}`)
        .send({ innings: 1, over: 2, bucket: '11+' }),
    ]);
    const statuses = dupResults.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);

    // fanB predicts 0-5 for over 2 (far bucket when over 2 scores 12 -> 0 pts!)
    const over2B = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .set('Authorization', `Bearer ${fanBToken}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(over2B.status).toBe(201);

    // Listen for live leaderboard WS event
    const ws = await openWs(`/ws?matchId=${testMatchId}`);
    const leaderboardEvents = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'leaderboard') leaderboardEvents.push(msg);
    });

    // Simulate 1 ball in over 1 (2 runs) -> over 1 MUST now be locked (409)
    const b1 = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batRuns: 2, extraType: 'none' });
    expect(b1.status).toBe(201);

    const lockedRes = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .set('Authorization', `Bearer ${fanCToken}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(lockedRes.status).toBe(409);
    expect(lockedRes.body.code).toBe('OVER_LOCKED');

    // Finish over 1 with 5 more legal balls (total = 2 + 2 + 1 + 1 + 1 + 1 = 8 runs -> "6-10")
    await request(ctx.app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batRuns: 2, extraType: 'none' });
    await request(ctx.app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ count: 4, batRuns: 1, extraType: 'none' });

    // Wait for async over-end scoring + WS broadcast
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for leaderboard WS')), 5000);
      const check = () => {
        if (leaderboardEvents.some((e) => e.over === 1)) {
          clearTimeout(timer);
          resolve();
        } else {
          setTimeout(check, 50);
        }
      };
      check();
    });

    const lb1Event = leaderboardEvents.find((e) => e.over === 1);
    expect(lb1Event.actualRuns).toBe(8);
    expect(lb1Event.actualBucket).toBe('6-10');

    // Verify REST leaderboard after over 1
    const lbRes1 = await request(ctx.app).get(`/api/matches/${testMatchId}/leaderboard`);
    expect(lbRes1.status).toBe(200);
    expect(lbRes1.body.leaderboard[0]).toMatchObject({
      rank: 1,
      name: 'Alpha Fan',
      points: 10,
      exactHits: 1,
      nearHits: 0,
    });
    expect(lbRes1.body.leaderboard.find((e) => e.name === 'Beta Fan')).toMatchObject({
      points: 3,
      nearHits: 1,
    });
    expect(lbRes1.body.leaderboard.find((e) => e.name === 'Gamma Fan')).toMatchObject({
      points: 3,
      nearHits: 1,
    });

    // Finish over 2 with 6 x 2 = 12 runs ("11+") -> fanA gets +10 (total 20), fanB gets +0 (total 3)
    await request(ctx.app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ count: 6, batRuns: 2, extraType: 'none' });

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for over 2 leaderboard WS')), 5000);
      const check = () => {
        if (leaderboardEvents.some((e) => e.over === 2)) {
          clearTimeout(timer);
          resolve();
        } else {
          setTimeout(check, 50);
        }
      };
      check();
    });

    const lbRes2 = await request(ctx.app).get(`/api/matches/${testMatchId}/leaderboard`);
    expect(lbRes2.body.leaderboard[0]).toMatchObject({
      rank: 1,
      name: 'Alpha Fan',
      points: 20,
      exactHits: 2,
    });
    expect(lbRes2.body.leaderboard.find((e) => e.name === 'Beta Fan').points).toBe(3);

    ws.close();
    await new Promise((r) => ws.once('close', r));
  }, 45000);
});
