import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { disconnectPrisma, prisma } from '../src/config/prisma.js';
import { createServerContext } from '../src/httpServer.js';
import { signToken } from '../src/services/authService.js';
import { onBallCommitted } from '../src/services/ballService.js';
import { createLlmService } from '../src/services/llmService.js';

const ts = Date.now();
const testMatchId = `m3-ai-${ts}`;
const createdUserIds = [];

let ctx;
let port;
let llmService;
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

beforeAll(async () => {
  await prisma.$connect();

  llmService = createLlmService({ provider: 'mock' });
  ctx = createServerContext({
    startSimulator: false,
    redisUrl: '',
    llmService,
  });
  await new Promise((r) => ctx.server.listen(0, '127.0.0.1', r));
  port = ctx.server.address().port;

  // 1-over test match so we can cleanly trigger G2 innings completion without touching demo.
  await prisma.match.create({
    data: {
      id: testMatchId,
      title: 'Test AI Match',
      teamA: 'IND',
      teamB: 'AUS',
      teamAFull: 'India XI',
      teamBFull: 'Australia XI',
      venue: 'Test Arena',
      format: 'T1',
      oversPerInnings: 1,
      status: 'live',
      currentInnings: 1,
      battingTeam: 'IND',
      bowlingTeam: 'AUS',
      lastSeq: 0,
      cycleNumber: 1,
    },
  });

  const admin = await prisma.user.create({
    data: { email: `m3a-${ts}-admin@example.com`, name: 'AI Admin', passwordHash: 'x', role: 'admin' },
  });
  createdUserIds.push(admin.id);
  adminToken = signToken(admin);
});

afterAll(async () => {
  await prisma.match.deleteMany({ where: { id: testMatchId } });
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await ctx.close();
  await disconnectPrisma();
});

describe('M6a, M6b & G2 — non-blocking commentary, grounded Ask, and innings summary', () => {
  it('M6a: broadcasts type="ball" in < 300ms after commit even when LLM commentary takes 800ms', async () => {
    // Inject an 800ms delay strictly for commentary generation
    llmService.setOverride(async (opts) => {
      if (opts.purpose === 'commentary') {
        await new Promise((r) => setTimeout(r, 800));
        return 'Delayed single-line commentary for the boundary!';
      }
      return createLlmService({ provider: 'mock' }).generateText(opts);
    });

    const ws = await openWs(`/ws?matchId=${testMatchId}`);
    let commitAt = 0;
    let ballEvent = null;
    let commentaryEvent = null;
    let ballReceivedAt = 0;

    const unsub = onBallCommitted(({ ball }) => {
      if (ball.matchId === testMatchId) commitAt = Date.now();
    });

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball' && !ballEvent) {
        ballEvent = msg;
        ballReceivedAt = Date.now();
      } else if (msg.type === 'commentary' && !commentaryEvent) {
        commentaryEvent = msg;
      }
    });

    try {
      const simRes = await request(ctx.app)
        .post(`/api/matches/${testMatchId}/simulate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ batRuns: 4, extraType: 'none', batter: 'Virat Kohli', bowler: 'Mitchell Starc' });

      expect(simRes.status).toBe(201);

      // Ball event must arrive immediately (< 300ms after commit), NOT waiting for 800ms LLM
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Ball WS timeout')), 1000);
        const check = () => {
          if (ballEvent) {
            clearTimeout(timer);
            resolve();
          } else {
            setTimeout(check, 10);
          }
        };
        check();
      });

      expect(ballReceivedAt - commitAt).toBeLessThan(300);
      expect(commentaryEvent).toBeNull(); // LLM is still running!

      // Now wait for the detached commentary WS event
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Commentary WS timeout')), 4000);
        const check = () => {
          if (commentaryEvent) {
            clearTimeout(timer);
            resolve();
          } else {
            setTimeout(check, 25);
          }
        };
        check();
      });

      expect(commentaryEvent.seq).toBe(ballEvent.seq);
      expect(commentaryEvent.commentary).toBe('Delayed single-line commentary for the boundary!');
      expect(commentaryEvent.commentary.includes('\n')).toBe(false);

      const dbBall = await prisma.ball.findUnique({ where: { id: ballEvent.id } });
      expect(dbBall.commentary).toBe('Delayed single-line commentary for the boundary!');
      expect(dbBall.commentaryStatus).toBe('ready');
    } finally {
      unsub();
      llmService.setOverride(null);
      ws.close();
      await new Promise((r) => ws.once('close', r));
    }
  }, 20000);

  it('M6b: answers grounded factual questions, refuses out-of-scope questions, and catches hallucinated numbers', async () => {
    // Add one more deterministic ball for Virat Kohli (total 4 + 6 = 10 runs off 2 balls)
    await request(ctx.app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batRuns: 6, extraType: 'none', batter: 'Virat Kohli', bowler: 'Mitchell Starc' });

    // 1. Factual grounded answer (works without auth token!)
    const factRes = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/ask`)
      .send({ question: 'Who is the top scorer?' });
    expect(factRes.status).toBe(200);
    expect(factRes.body.answer).toContain('Virat Kohli');
    expect(factRes.body.answer).toContain('10');

    // 2. Unanswerable question refusal
    const refuseRes = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/ask`)
      .send({ question: 'What is the weather temperature at the stadium right now?' });
    expect(refuseRes.status).toBe(200);
    expect(refuseRes.body.answer.toLowerCase()).toMatch(/not contain|unavailable|cannot/);

    // 3. Numeric hallucination guardrail
    llmService.setOverride(async () => 'Virat Kohli scored 187 runs off 45 balls.');
    try {
      const guardRes = await request(ctx.app)
        .post(`/api/matches/${testMatchId}/ask`)
        .send({ question: 'How many runs did Virat Kohli score?' });
      expect(guardRes.status).toBe(200);
      expect(guardRes.body.answer).not.toContain('187');
      expect(guardRes.body.answer).not.toContain('45');
    } finally {
      llmService.setOverride(null);
    }
  }, 20000);

  it('G2: generates and broadcasts innings summary with exactly 3 highlights when innings 1 completes', async () => {
    const ws = await openWs(`/ws?matchId=${testMatchId}`);
    const summaryEvents = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'innings_summary') summaryEvents.push(msg);
    });

    // We already bowled 2 legal balls in this 1-over match; 4 more finish innings 1.
    const simEnd = await request(ctx.app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ count: 4, batRuns: 1, extraType: 'none', batter: 'Rohit Sharma', bowler: 'Pat Cummins' });
    expect(simEnd.status).toBe(201);

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Innings summary WS timeout')), 5000);
      const check = () => {
        if (summaryEvents.length >= 1) {
          clearTimeout(timer);
          resolve();
        } else {
          setTimeout(check, 25);
        }
      };
      check();
    });

    expect(summaryEvents[0].innings).toBe(1);
    expect(typeof summaryEvents[0].summary).toBe('string');
    expect(Array.isArray(summaryEvents[0].highlights)).toBe(true);
    expect(summaryEvents[0].highlights.length).toBe(3);

    const restRes = await request(ctx.app).get(`/api/matches/${testMatchId}/summaries`);
    expect(restRes.status).toBe(200);
    expect(restRes.body.summaries.length).toBe(1);
    expect(restRes.body.summaries[0].highlights.length).toBe(3);

    ws.close();
    await new Promise((r) => ws.once('close', r));
  }, 25000);
});
