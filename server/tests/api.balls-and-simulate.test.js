import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { disconnectPrisma, prisma } from '../src/config/prisma.js';
import { createServerContext } from '../src/httpServer.js';
import { signToken } from '../src/services/authService.js';
import { createLlmService } from '../src/services/llmService.js';

const testPrefix = `m2-balls-${Date.now()}`;
const createdUserIds = [];

let ctx;
let fanToken = '';
let adminToken = '';

beforeAll(async () => {
  await prisma.$connect();

  ctx = createServerContext({
    startSimulator: false,
    redisUrl: '',
    llmService: createLlmService({ provider: 'mock' }),
  });
  await new Promise((resolve) => ctx.server.listen(0, '127.0.0.1', resolve));

  const [fanUser, adminUser] = await Promise.all([
    prisma.user.create({
      data: {
        email: `${testPrefix}-fan@example.com`,
        name: 'M2 Fan',
        passwordHash: 'not-used',
        role: 'fan',
      },
    }),
    prisma.user.create({
      data: {
        email: `${testPrefix}-admin@example.com`,
        name: 'M2 Admin',
        passwordHash: 'not-used',
        role: 'admin',
      },
    }),
  ]);

  createdUserIds.push(fanUser.id, adminUser.id);
  fanToken = signToken(fanUser);
  adminToken = signToken(adminUser);
});

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await ctx.close();
  await disconnectPrisma();
});

describe('API — balls & simulate', () => {
  it('POST /api/matches/demo/simulate rejects unauthenticated (401) and fan (403)', async () => {
    const noAuth = await request(ctx.app).post('/api/matches/demo/simulate').send({});
    expect(noAuth.status).toBe(401);

    const fanRes = await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({});
    expect(fanRes.status).toBe(403);
  });

  it('POST /api/matches/demo/simulate creates consecutive seq values for admin', async () => {
    const r1 = await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(r1.status).toBe(201);
    expect(r1.body.ball.type).toBe('ball');
    expect(Number.isInteger(r1.body.ball.seq)).toBe(true);
    expect(r1.body.scoreboard).toBeDefined();

    const r2 = await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    const r3 = await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(r2.body.ball.seq).toBe(r1.body.ball.seq + 1);
    expect(r3.body.ball.seq).toBe(r2.body.ball.seq + 1);

    const sinceRes = await request(ctx.app).get(
      `/api/matches/demo/balls?since=${r1.body.ball.seq}`
    );
    expect(sinceRes.status).toBe(200);
    expect(sinceRes.body.balls.map((b) => b.seq)).toEqual([
      r2.body.ball.seq,
      r3.body.ball.seq,
    ]);
  }, 20000);

  it('supports deterministic delivery overrides (wide and wicket)', async () => {
    const before = await request(ctx.app).get('/api/matches');
    const demoBefore = before.body.matches.find((m) => m.id === 'demo');
    const oversBefore = demoBefore.scoreboard.overs;

    const wideRes = await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ extraType: 'wide', batRuns: 0, extraRuns: 1 });

    expect(wideRes.status).toBe(201);
    expect(wideRes.body.ball.isLegal).toBe(false);
    expect(wideRes.body.ball.extraType).toBe('wide');
    expect(wideRes.body.scoreboard.overs).toBe(oversBefore);

    const wicketRes = await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isWicket: true, wicketType: 'bowled', batRuns: 0, extraType: 'none' });

    expect(wicketRes.status).toBe(201);
    expect(wicketRes.body.ball.isWicket).toBe(true);
    expect(wicketRes.body.ball.wicketType).toBe('bowled');
  }, 20000);

  it('validates since param (400) and unknown match (404)', async () => {
    const negSince = await request(ctx.app).get('/api/matches/demo/balls?since=-1');
    expect(negSince.status).toBe(400);

    const alphaSince = await request(ctx.app).get('/api/matches/demo/balls?since=abc');
    expect(alphaSince.status).toBe(400);

    const missingMatch = await request(ctx.app).get('/api/matches/does-not-exist/balls?since=0');
    expect(missingMatch.status).toBe(404);
  });
});
