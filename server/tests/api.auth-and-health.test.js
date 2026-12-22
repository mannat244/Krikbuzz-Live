import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { disconnectPrisma, prisma } from '../src/config/prisma.js';
import { requireAdmin, requireAuth } from '../src/middleware/auth.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { signToken } from '../src/services/authService.js';

const testPrefix = `test-${Date.now()}`;
const fanEmail = `${testPrefix}-fan@example.com`;
const adminEmail = `${testPrefix}-admin@example.com`;
const createdEmails = [];

let fanToken = '';
let adminToken = '';

// Test-only Express instance for verifying requireAdmin without adding fake production routes.
const adminTestApp = express();
adminTestApp.get('/admin-check', requireAuth, requireAdmin, (req, res) => {
  res.status(200).json({ ok: true, role: req.user.role });
});
adminTestApp.use(errorHandler);

beforeAll(async () => {
  await prisma.$connect();

  const adminUser = await prisma.user.create({
    data: {
      email: adminEmail.toLowerCase(),
      name: 'Test Admin',
      passwordHash: 'not-used-for-token-test',
      role: 'admin',
    },
  });
  createdEmails.push(adminUser.email);
  adminToken = signToken(adminUser);
});

afterAll(async () => {
  if (createdEmails.length > 0) {
    await prisma.user.deleteMany({
      where: { email: { in: createdEmails } },
    });
  }
  await disconnectPrisma();
});

describe('API — health & auth', () => {
  it('GET /api/health returns 200 with exact { status: "ok" }', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('POST /api/auth/signup creates fan user, hides passwordHash, and ignores client role', async () => {
    const mixedCaseEmail = fanEmail.replace('fan@', 'Fan@');
    const res = await request(app).post('/api/auth/signup').send({
      email: mixedCaseEmail,
      password: 'password123',
      name: 'Test Fan',
      role: 'admin',
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      email: fanEmail.toLowerCase(),
      name: 'Test Fan',
      role: 'fan',
    });
    expect(res.body.user.passwordHash).toBeUndefined();

    fanToken = res.body.token;
    createdEmails.push(fanEmail.toLowerCase());
  });

  it('POST /api/auth/signup returns 409 on duplicate email (case-insensitive)', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: fanEmail.toUpperCase(),
      password: 'password123',
      name: 'Duplicate Fan',
    });

    expect(res.status).toBe(409);
  });

  it('POST /api/auth/signup returns 400 on invalid payload', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: 'not-an-email',
      password: '123',
      name: 'A',
    });

    expect(res.status).toBe(400);
  });

  it('POST /api/auth/login returns 200 with valid credentials and 401 on invalid credentials', async () => {
    const okRes = await request(app).post('/api/auth/login').send({
      email: fanEmail,
      password: 'password123',
    });
    expect(okRes.status).toBe(200);
    expect(typeof okRes.body.token).toBe('string');
    expect(okRes.body.user.email).toBe(fanEmail.toLowerCase());
    expect(okRes.body.user.passwordHash).toBeUndefined();

    const wrongPwRes = await request(app).post('/api/auth/login').send({
      email: fanEmail,
      password: 'wrong-password',
    });
    expect(wrongPwRes.status).toBe(401);

    const unknownRes = await request(app).post('/api/auth/login').send({
      email: `${testPrefix}-missing@example.com`,
      password: 'password123',
    });
    expect(unknownRes.status).toBe(401);
  });

  it('GET /api/auth/me rejects missing/invalid Bearer tokens with 401 and accepts valid token', async () => {
    const noHeader = await request(app).get('/api/auth/me');
    expect(noHeader.status).toBe(401);

    const malformed = await request(app).get('/api/auth/me').set('Authorization', 'Token abc');
    expect(malformed.status).toBe(401);

    const invalid = await request(app).get('/api/auth/me').set('Authorization', 'Bearer invalid.jwt.token');
    expect(invalid.status).toBe(401);

    const valid = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${fanToken}`);
    expect(valid.status).toBe(200);
    expect(valid.body.user.email).toBe(fanEmail.toLowerCase());
  });

  it('requireAdmin rejects unauthenticated (401) and fan (403), allows admin (200)', async () => {
    const noAuth = await request(adminTestApp).get('/admin-check');
    expect(noAuth.status).toBe(401);

    const fanRes = await request(adminTestApp)
      .get('/admin-check')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(fanRes.status).toBe(403);

    const adminRes = await request(adminTestApp)
      .get('/admin-check')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body).toEqual({ ok: true, role: 'admin' });
  });
});
