import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { createEventBus } from './realtime/eventBus.js';
import { createWsHub } from './realtime/wsHub.js';
import { createSimulatorService } from './services/simulatorService.js';

/**
 * Reusable HTTP + WebSocket server factory.
 * Tests can spin up ephemeral servers on port 0 and call close() cleanly with zero open handles.
 * @param {object} [options]
 * @param {boolean} [options.startSimulator=false]
 * @param {string} [options.redisUrl=env.REDIS_URL]
 * @param {number} [options.simulatorIntervalMs=env.SIMULATOR_INTERVAL_MS]
 * @param {number} [options.wsHeartbeatMs=env.WS_HEARTBEAT_MS]
 */
export function createServerContext({
  startSimulator = false,
  redisUrl = env.REDIS_URL,
  simulatorIntervalMs = env.SIMULATOR_INTERVAL_MS,
  wsHeartbeatMs = env.WS_HEARTBEAT_MS,
} = {}) {
  const eventBus = createEventBus({ redisUrl });
  const simulator = createSimulatorService({ eventBus, intervalMs: simulatorIntervalMs });

  const app = createApp();
  app.locals.eventBus = eventBus;
  app.locals.simulator = simulator;

  const server = http.createServer(app);
  const wsHub = createWsHub({ server, eventBus, heartbeatMs: wsHeartbeatMs });

  if (startSimulator) {
    simulator.startLoop('demo');
  }

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;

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
    close,
  };
}
