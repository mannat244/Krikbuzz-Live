import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { createEventBus } from './realtime/eventBus.js';
import { createWsHub } from './realtime/wsHub.js';
import { createAiMatchService } from './services/aiMatchService.js';
import { onBallCommitted } from './services/ballService.js';
import { createLlmService } from './services/llmService.js';
import { createModerationService } from './services/moderationService.js';
import { scoreCompletedOver } from './services/predictionService.js';
import { createRateLimiter } from './services/rateLimiter.js';
import { createSimulatorService } from './services/simulatorService.js';

/**
 * Reusable HTTP + WebSocket server factory.
 * Tests can spin up ephemeral servers on port 0, inject a custom/mock llmService,
 * and call close() cleanly with zero open handles or leaked listeners.
 */
export function createServerContext({
  startSimulator = false,
  redisUrl = env.REDIS_URL,
  simulatorIntervalMs = env.SIMULATOR_INTERVAL_MS,
  wsHeartbeatMs = env.WS_HEARTBEAT_MS,
  llmService: injectedLlmService = null,
  enableAiHooks = true,
} = {}) {
  const eventBus = createEventBus({ redisUrl });
  const simulator = createSimulatorService({ eventBus, intervalMs: simulatorIntervalMs });
  const llmService = injectedLlmService || createLlmService();
  const rateLimiter = createRateLimiter({ getRedisClient: () => eventBus.getRedisClient() });
  const moderationService = createModerationService({ llmService });
  const aiMatchService = createAiMatchService({ llmService, eventBus });

  const app = createApp();
  app.locals.eventBus = eventBus;
  app.locals.simulator = simulator;
  app.locals.llmService = llmService;
  app.locals.rateLimiter = rateLimiter;
  app.locals.moderationService = moderationService;
  app.locals.aiMatchService = aiMatchService;

  const unsubscribeHooks = [];

  if (enableAiHooks) {
    const unsub = onBallCommitted(({ matchId, ball, inningsEnded }) => {
      // M4: Automatic idempotent over-end prediction scoring (fire-and-forget after commit).
      void scoreCompletedOver(matchId, ball.cycleNumber, ball.innings, ball.over, {
        eventBus,
      }).catch((err) => {
        console.warn(`[hooks:predictions] ${err.message}`);
      });

      // M6a: Strictly non-blocking 1-line AI ball commentary.
      void aiMatchService.generateBallCommentaryAsync(ball).catch((err) => {
        console.warn(`[hooks:commentary] ${err.message}`);
      });

      // G2: AI innings summary with 3 highlights when innings ends.
      if (inningsEnded) {
        void aiMatchService
          .generateInningsSummaryAsync(matchId, ball.cycleNumber, ball.innings)
          .catch((err) => {
            console.warn(`[hooks:summary] ${err.message}`);
          });
      }
    });
    unsubscribeHooks.push(unsub);
  }

  const server = http.createServer(app);
  const wsHub = createWsHub({ server, eventBus, heartbeatMs: wsHeartbeatMs });

  if (startSimulator) {
    simulator.startLoop('demo');
  }

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;

    for (const unsub of unsubscribeHooks) {
      unsub();
    }
    unsubscribeHooks.length = 0;

    await simulator.stopAll();
    await wsHub.close();
    await new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });
    await eventBus.close();
  }

  return {
    server,
    app,
    eventBus,
    wsHub,
    simulator,
    llmService,
    rateLimiter,
    moderationService,
    aiMatchService,
    close,
  };
}
