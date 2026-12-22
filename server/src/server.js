import { env } from './config/env.js';
import { disconnectPrisma, prisma } from './config/prisma.js';
import { createServerContext } from './httpServer.js';

let context;

async function start() {
  await prisma.$connect();
  console.log('Connected to PostgreSQL');

  context = createServerContext({
    startSimulator: env.SIMULATOR_ENABLED,
    redisUrl: env.REDIS_URL,
    simulatorIntervalMs: env.SIMULATOR_INTERVAL_MS,
    wsHeartbeatMs: env.WS_HEARTBEAT_MS,
  });

  await new Promise((resolve) => {
    context.server.listen(env.PORT, '0.0.0.0', resolve);
  });

  console.log(`EventBus mode: ${context.eventBus.getMode()}`);
  console.log(
    `LLM provider: ${context.llmService.getProvider()} (model: ${context.llmService.getModel()})`
  );
  console.log(
    `Demo simulator: ${env.SIMULATOR_ENABLED ? `enabled (${env.SIMULATOR_INTERVAL_MS}ms)` : 'disabled'}`
  );
  console.log(`Krikbuzz Live server listening on http://localhost:${env.PORT}`);
}

async function shutdown(signal) {
  console.log(`Received ${signal}. Shutting down gracefully...`);
  if (context) {
    await context.close();
  }
  await disconnectPrisma();
  console.log('Server closed cleanly');
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start().catch(async (error) => {
  console.error('Failed to start server:', error.message);
  if (context) {
    await context.close().catch(() => {});
  }
  await disconnectPrisma();
  process.exit(1);
});
