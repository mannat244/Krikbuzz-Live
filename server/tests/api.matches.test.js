import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { disconnectPrisma, prisma } from '../src/config/prisma.js';

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await disconnectPrisma();
});

describe('API — matches', () => {
  it('GET /api/matches returns 200 with seeded demo match and valid scoreboard', async () => {
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);
    expect(res.body.matches.length).toBeGreaterThanOrEqual(1);

    const demoMatch = res.body.matches[0];
    expect(demoMatch.id).toBe('demo');
    expect(demoMatch.scoreboard).toBeDefined();
    expect(typeof demoMatch.scoreboard.runs).toBe('number');
    expect(typeof demoMatch.scoreboard.wickets).toBe('number');
    expect(typeof demoMatch.scoreboard.overs).toBe('string');
    expect(typeof demoMatch.scoreboard.runRate).toBe('number');
  });
});
