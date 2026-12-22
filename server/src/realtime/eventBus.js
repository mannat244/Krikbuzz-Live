import { EventEmitter } from 'node:events';
import Redis from 'ioredis';

const RENEW_LEASE_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

const RELEASE_LEASE_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

/**
 * Create a unified Pub/Sub EventBus backed by Redis (ioredis) when redisUrl is provided,
 * or an in-process EventEmitter fallback otherwise.
 * @param {{ redisUrl?: string }} [options]
 */
export function createEventBus({ redisUrl = '' } = {}) {
  const trimmedUrl = (redisUrl || '').trim();
  const listeners = new Map();

  if (!trimmedUrl) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);

    return {
      getMode() {
        return 'in-memory';
      },

      async publish(channel, messageString) {
        emitter.emit(channel, messageString);
      },

      async subscribe(channel, listener) {
        let channelListeners = listeners.get(channel);
        if (!channelListeners) {
          channelListeners = new Set();
          listeners.set(channel, channelListeners);
        }
        channelListeners.add(listener);
        emitter.on(channel, listener);
      },

      async unsubscribe(channel, listener) {
        const channelListeners = listeners.get(channel);
        if (!channelListeners) return;
        channelListeners.delete(listener);
        emitter.off(channel, listener);
        if (channelListeners.size === 0) {
          listeners.delete(channel);
        }
      },

      async acquireOrRenewLease(_key, _instanceId, _ttlMs) {
        return true;
      },

      async releaseLease(_key, _instanceId) {
        return true;
      },

      getRedisClient() {
        return null;
      },

      async close() {
        emitter.removeAllListeners();
        listeners.clear();
      },
    };
  }

  // Redis Pub/Sub mode — strict two-connection rule (pubClient & subClient).
  const isTls = trimmedUrl.startsWith('rediss://');
  const commonOptions = {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    retryStrategy(times) {
      if (times > 5) {
        return null;
      }
      return Math.min(times * 200, 1500);
    },
    ...(isTls ? { tls: {} } : {}),
  };

  const pubClient = new Redis(trimmedUrl, commonOptions);
  const subClient = new Redis(trimmedUrl, commonOptions);

  pubClient.on('error', (err) => {
    console.warn(`[eventBus:pub] Redis error: ${err.message}`);
  });
  subClient.on('error', (err) => {
    console.warn(`[eventBus:sub] Redis error: ${err.message}`);
  });

  subClient.on('message', (channel, message) => {
    const channelListeners = listeners.get(channel);
    if (!channelListeners) return;
    for (const listener of channelListeners) {
      try {
        listener(message);
      } catch (err) {
        console.warn(`[eventBus] Listener error on ${channel}: ${err.message}`);
      }
    }
  });

  return {
    getMode() {
      return 'redis';
    },

    async publish(channel, messageString) {
      await pubClient.publish(channel, messageString);
    },

    async subscribe(channel, listener) {
      let channelListeners = listeners.get(channel);
      const isFirst = !channelListeners || channelListeners.size === 0;
      if (!channelListeners) {
        channelListeners = new Set();
        listeners.set(channel, channelListeners);
      }
      channelListeners.add(listener);
      if (isFirst) {
        await subClient.subscribe(channel);
      }
    },

    async unsubscribe(channel, listener) {
      const channelListeners = listeners.get(channel);
      if (!channelListeners) return;
      channelListeners.delete(listener);
      if (channelListeners.size === 0) {
        listeners.delete(channel);
        await subClient.unsubscribe(channel);
      }
    },

    /**
     * Acquire or renew a short Redis leader lease so only one instance drives demo ticks.
     */
    async acquireOrRenewLease(key, instanceId, ttlMs) {
      try {
        const acquired = await pubClient.set(key, instanceId, 'PX', ttlMs, 'NX');
        if (acquired === 'OK') return true;
        const renewed = await pubClient.eval(RENEW_LEASE_LUA, 1, key, instanceId, String(ttlMs));
        return Number(renewed) === 1;
      } catch (err) {
        console.warn(`[eventBus] Lease check failed: ${err.message}`);
        return false;
      }
    },

    async releaseLease(key, instanceId) {
      try {
        await pubClient.eval(RELEASE_LEASE_LUA, 1, key, instanceId);
      } catch {
        // Ignore errors during shutdown lease release.
      }
    },

    getRedisClient() {
      return pubClient;
    },

    async close() {
      listeners.clear();
      const closeClient = async (client) => {
        try {
          if (client.status === 'end') return;
          await client.quit();
        } catch {
          client.disconnect();
        }
      };
      await Promise.all([closeClient(subClient), closeClient(pubClient)]);
    },
  };
}
