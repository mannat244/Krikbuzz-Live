import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { getBallsSince, requireMatch } from '../services/ballService.js';
import { getRecentChatMessages, postChatMessage } from '../services/chatService.js';
import { listMatches } from '../services/matchService.js';
import {
  getLeaderboard,
  getUserPredictions,
  submitPrediction,
} from '../services/predictionService.js';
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

const predictionSchema = z.object({
  innings: z.coerce.number().int().min(1, { error: 'Innings must be 1 or 2' }).max(2, { error: 'Innings must be 1 or 2' }),
  over: z.coerce.number().int().min(1, { error: 'Over must be at least 1' }),
  bucket: z.enum(['0-5', '6-10', '11+'], {
    error: 'Bucket must be one of: "0-5", "6-10", "11+"',
  }),
});

const chatSchema = z.object({
  text: z
    .string({ error: 'Message text is required' })
    .trim()
    .min(1, { error: 'Message text cannot be empty' })
    .max(300, { error: 'Message text must be at most 300 characters' }),
});

const askSchema = z.object({
  question: z
    .string({ error: 'Question is required' })
    .trim()
    .min(2, { error: 'Question must be at least 2 characters' })
    .max(400, { error: 'Question must be at most 400 characters' }),
});

const commentarySettingSchema = z.object({
  enabled: z.boolean({ error: 'enabled must be a boolean' }),
});

router.get('/', async (_req, res) => {
  const matches = await listMatches();
  res.status(200).json({ matches });
});

router.get('/settings/commentary', (req, res) => {
  const aiMatchService = req.app.locals.aiMatchService;
  const enabled = aiMatchService ? aiMatchService.isCommentaryEnabled() : true;
  res.status(200).json({ enabled });
});

router.post(
  '/settings/commentary',
  requireAuth,
  requireAdmin,
  validateBody(commentarySettingSchema),
  (req, res) => {
    const aiMatchService = req.app.locals.aiMatchService;
    if (!aiMatchService) {
      throw new AppError('AI service is not initialized', 503, 'AI_UNAVAILABLE');
    }
    const enabled = aiMatchService.setCommentaryEnabled(req.body.enabled);
    res.status(200).json({ enabled });
  }
);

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

// --- M4: Predictions & Live Leaderboard ---

router.post(
  '/:id/predictions',
  requireAuth,
  validateBody(predictionSchema),
  async (req, res) => {
    const prediction = await submitPrediction(req.params.id, req.user.id, req.body);
    res.status(201).json({ prediction });
  }
);

router.get('/:id/predictions/me', requireAuth, async (req, res) => {
  const predictions = await getUserPredictions(req.params.id, req.user.id);
  res.status(200).json({ predictions });
});

router.get('/:id/leaderboard', async (req, res) => {
  const matchId = req.params.id;
  const leaderboard = await getLeaderboard(matchId);
  res.status(200).json({ matchId, leaderboard });
});

// --- M5: Fan Chat, Rate Limiting & AI Moderation ---

router.get('/:id/chat', async (req, res) => {
  const rawLimit = req.query.limit;
  const limit =
    typeof rawLimit === 'string' && /^\d+$/.test(rawLimit.trim())
      ? Number(rawLimit.trim())
      : 50;
  const messages = await getRecentChatMessages(req.params.id, limit);
  res.status(200).json({ messages });
});

router.post(
  '/:id/chat',
  requireAuth,
  validateBody(chatSchema),
  async (req, res) => {
    const { eventBus, rateLimiter, moderationService } = req.app.locals;
    if (!rateLimiter || !moderationService) {
      throw new AppError('Chat services are not initialized', 503, 'CHAT_UNAVAILABLE');
    }

    try {
      const message = await postChatMessage(req.params.id, req.user, req.body.text, {
        eventBus,
        rateLimiter,
        moderationService,
      });
      res.status(201).json({ message });
    } catch (err) {
      if (err instanceof AppError && err.statusCode === 429 && err.details?.retryAfterSeconds) {
        res.set('Retry-After', String(err.details.retryAfterSeconds));
      }
      if (err instanceof AppError && err.statusCode === 422 && err.details?.reason) {
        res.status(422).json({
          error: err.message,
          code: err.code,
          reason: err.details.reason,
        });
        return;
      }
      throw err;
    }
  }
);

// --- M6b: Grounded Ask the Match ---

router.post('/:id/ask', validateBody(askSchema), async (req, res) => {
  const aiMatchService = req.app.locals.aiMatchService;
  if (!aiMatchService) {
    throw new AppError('AI service is not initialized', 503, 'AI_UNAVAILABLE');
  }

  const result = await aiMatchService.askTheMatch(req.params.id, req.body.question);
  res.status(200).json(result);
});

// --- G2: AI Innings Summaries ---

router.get('/:id/summaries', async (req, res) => {
  const aiMatchService = req.app.locals.aiMatchService;
  if (!aiMatchService) {
    throw new AppError('AI service is not initialized', 503, 'AI_UNAVAILABLE');
  }

  const summaries = await aiMatchService.getMatchSummaries(req.params.id);
  if (summaries === null) {
    throw new AppError(`Match not found: ${req.params.id}`, 404, 'MATCH_NOT_FOUND');
  }
  res.status(200).json({ summaries });
});

export default router;
