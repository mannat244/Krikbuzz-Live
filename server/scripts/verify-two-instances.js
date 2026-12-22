import bcrypt from 'bcryptjs';
import WebSocket from 'ws';
import { env } from '../src/config/env.js';
import { disconnectPrisma, prisma } from '../src/config/prisma.js';
import { createServerContext } from '../src/httpServer.js';
import { signToken } from '../src/services/authService.js';

function waitForOpen(ws) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS open timeout')), 5000);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve();
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitForBall(ws, expectedSeq, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for seq=${expectedSeq}`)),
      timeoutMs
    );

    const onMessage = (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball' && msg.seq === expectedSeq) {
        clearTimeout(timer);
        ws.off('message', onMessage);
        resolve({ msg, elapsedMs: Date.now() - start });
      }
    };

    ws.on('message', onMessage);
  });
}

async function run() {
  if (!env.REDIS_URL) {
    console.log('G1 skipped: REDIS_URL is not configured in server/.env.');
    console.log(
      'To verify 2-instance Redis Pub/Sub scaling, set REDIS_URL=rediss://default:<UPSTASH_TOKEN>@<UPSTASH_HOST>:6379 and rerun: npm run verify:g1'
    );
    return;
  }

  await prisma.$connect();

  const instanceA = createServerContext({ startSimulator: false, redisUrl: env.REDIS_URL });
  const instanceB = createServerContext({ startSimulator: false, redisUrl: env.REDIS_URL });

  const adminEmail = `g1-verify-${Date.now()}@example.com`;
  let adminUser;
  let wsA;
  let wsB;

  try {
    await new Promise((r) => instanceA.server.listen(0, '127.0.0.1', r));
    await new Promise((r) => instanceB.server.listen(0, '127.0.0.1', r));

    const portA = instanceA.server.address().port;
    const portB = instanceB.server.address().port;

    adminUser = await prisma.user.create({
      data: {
        email: adminEmail,
        name: 'G1 Verifier',
        passwordHash: await bcrypt.hash('verify123456', 6),
        role: 'admin',
      },
    });
    const token = signToken(adminUser);

    wsA = new WebSocket(`ws://127.0.0.1:${portA}/ws?matchId=demo`);
    wsB = new WebSocket(`ws://127.0.0.1:${portB}/ws?matchId=demo`);
    await Promise.all([waitForOpen(wsA), waitForOpen(wsB)]);

    // Small pause to ensure Redis SUBSCRIBE round-trips finish on both instances.
    await new Promise((r) => setTimeout(r, 300));

    const matchBefore = await prisma.match.findUnique({ where: { id: 'demo' } });
    const expectedSeq = matchBefore.lastSeq + 1;

    const promiseA = waitForBall(wsA, expectedSeq, 2000);
    const promiseB = waitForBall(wsB, expectedSeq, 2000);

    const simRes = await fetch(`http://127.0.0.1:${portA}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({}),
    });

    if (simRes.status !== 201) {
      throw new Error(`Simulate on Instance A failed with HTTP ${simRes.status}`);
    }

    const [resA, resB] = await Promise.all([promiseA, promiseB]);
    console.log(
      `G1 PASSED: seq=${expectedSeq} delivered via Redis Pub/Sub to Instance A (${resA.elapsedMs}ms) and Instance B (${resB.elapsedMs}ms).`
    );
  } finally {
    if (wsA) wsA.close();
    if (wsB) wsB.close();
    await Promise.all([instanceA.close(), instanceB.close()]);
    if (adminUser) {
      await prisma.user.deleteMany({ where: { id: adminUser.id } });
    }
    await disconnectPrisma();
  }
}

run().catch((err) => {
  console.error(`G1 FAILED: ${err.message}`);
  process.exit(1);
});
