import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { getBallsSince, requireMatch } from '../services/ballService.js';
import { listMatches } from '../services/matchService.js';
import { AppError } from '../utils/errors.js';

const router = Router();

const simulateSchema = z
  .object({
    action: z.enum(['start', 'stop', 'reset']).optional(),
    count: z.coerce.number().int().min(1).max(12).optional(),
    batRuns: z.coerce.number().int().min(0).max(6).optional(),
    extraType: z.enum(['none', 'wide', 'no_ball', 'bye', 'leg_bye']).optional(),
    extraRuns: z.coerce.number().int().min(0).max(5).optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.enum(['caught', 'bowled', 'lbw', 'run_out', 'stumped']).optional(),
    batter: z.string().trim().min(1).max(80).optional(),
    bowler: z.string().trim().min(1).max(80).optional(),
  })
  .optional()
  .default({});

router.get('/', async (_req, res) => {
  const matches = await listMatches();
  res.status(200).json({ matches });
});

router.get('/:id/balls', async (req, res) => {
  const matchId = req.params.id;
  const rawSince = req.query.since;

  let sinceSeq = 0;
  if (rawSince !== undefined) {
    if (typeof rawSince !== 'string' || !/^\d+$/.test(rawSince.trim())) {
      throw new AppError('Query parameter since must be a non-negative integer', 400, 'INVALID_SINCE');
    }
    sinceSeq = Number(rawSince.trim());
    if (!Number.isSafeInteger(sinceSeq) || sinceSeq < 0) {
      throw new AppError('Query parameter since must be a non-negative integer', 400, 'INVALID_SINCE');
    }
  }

  const balls = await getBallsSince(matchId, sinceSeq);
  res.status(200).json({ balls });
});

router.post(
  '/:id/simulate',
  requireAuth,
  requireAdmin,
  validateBody(simulateSchema),
  async (req, res) => {
    const matchId = req.params.id;
    const simulator = req.app.locals.simulator;

    if (!simulator) {
      throw new AppError('Simulator service is not initialized', 503, 'SIMULATOR_UNAVAILABLE');
    }

    await requireMatch(matchId);

    const body = req.body ?? {};

    if (body.action) {
      if (body.action === 'start') {
        simulator.startLoop(matchId);
        res.status(200).json({ status: 'started', matchId });
        return;
      }
      if (body.action === 'stop') {
        await simulator.stopLoop(matchId);
        res.status(200).json({ status: 'stopped', matchId });
        return;
      }
      if (body.action === 'reset') {
        const updated = await simulator.resetMatch(matchId);
        res.status(200).json({
          status: 'reset',
          matchId,
          cycleNumber: updated.cycleNumber,
          lastSeq: updated.lastSeq,
        });
        return;
      }
    }

    const count = body.count ?? 1;
    const overrides = {
      ...(body.batRuns !== undefined ? { batRuns: body.batRuns } : {}),
      ...(body.extraType !== undefined ? { extraType: body.extraType } : {}),
      ...(body.extraRuns !== undefined ? { extraRuns: body.extraRuns } : {}),
      ...(body.isWicket !== undefined ? { isWicket: body.isWicket } : {}),
      ...(body.wicketType !== undefined ? { wicketType: body.wicketType } : {}),
      ...(body.batter !== undefined ? { batter: body.batter } : {}),
      ...(body.bowler !== undefined ? { bowler: body.bowler } : {}),
    };

    const createdBalls = [];
    let lastScoreboard = null;

    for (let i = 0; i < count; i += 1) {
      const result = await simulator.simulateNextBall(matchId, overrides);
      createdBalls.push(result.ball);
      lastScoreboard = result.scoreboard;
    }

    res.status(201).json({
      ball: createdBalls[createdBalls.length - 1],
      balls: createdBalls,
      scoreboard: lastScoreboard,
    });
  }
);

export default router;
