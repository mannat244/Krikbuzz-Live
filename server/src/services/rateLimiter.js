import crypto from 'node:crypto';

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowStart = tonumber(ARGV[2])
local maxRequests = tonumber(ARGV[3])
local member = ARGV[4]
local ttlMs = tonumber(ARGV[5])

redis.call("ZREMRANGEBYSCORE", key, 0, windowStart)
local current = redis.call("ZCARD", key)

if current >= maxRequests then
  local oldest = redis.call("ZRANGE", key, 0, 0, "WITHSCORES")
  local retryAfterMs = ttlMs
  if oldest and #oldest >= 2 then
    retryAfterMs = math.max(1000, tonumber(oldest[2]) + ttlMs - now)
  end
  return {0, 0, retryAfterMs}
end

redis.call("ZADD", key, now, member)
redis.call("PEXPIRE", key, ttlMs)
return {1, maxRequests - current - 1, 0}
`;

/**
 * Create a sliding-window rate limiter backed by Redis (via pubClient) when available,
 * with an in-memory timestamp map fallback.
 * @param {{ getRedisClient?: () => object | null }} [options]
 */
export function createRateLimiter({ getRedisClient = () => null } = {}) {
  /** @type {Map<string, number[]>} */
  const memoryBuckets = new Map();

  function checkInMemory(key, max, windowMs) {
    const now = Date.now();
    const windowStart = now - windowMs;
    const existing = (memoryBuckets.get(key) || []).filter((ts) => ts > windowStart);

    if (existing.length >= max) {
      const oldest = existing[0];
      const retryAfterMs = Math.max(1000, oldest + windowMs - now);
      memoryBuckets.set(key, existing);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      };
    }

    existing.push(now);
    memoryBuckets.set(key, existing);
    return {
      allowed: true,
      remaining: Math.max(0, max - existing.length),
      retryAfterSeconds: 0,
    };
  }

  /**
   * Check and consume one slot in the sliding window.
   * @param {string} key
   * @param {number} max
   * @param {number} windowMs
   * @returns {Promise<{ allowed: boolean, remaining: number, retryAfterSeconds: number }>}
   */
  async function checkAndConsume(key, max, windowMs) {
    const redis = getRedisClient();
    if (redis && redis.status === 'ready') {
      try {
        const now = Date.now();
        const windowStart = now - windowMs;
        const member = `${now}-${crypto.randomUUID()}`;
        const result = await redis.eval(
          SLIDING_WINDOW_LUA,
          1,
          key,
          String(now),
          String(windowStart),
          String(max),
          member,
          String(windowMs)
        );
        const allowed = Number(result[0]) === 1;
        const remaining = Number(result[1]);
        const retryAfterMs = Number(result[2]);
        return {
          allowed,
          remaining,
          retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(retryAfterMs / 1000)),
        };
      } catch (err) {
        console.warn(`[rateLimiter] Redis error, using in-memory fallback: ${err.message}`);
      }
    }

    return checkInMemory(key, max, windowMs);
  }

  function resetMemory() {
    memoryBuckets.clear();
  }

  return {
    checkAndConsume,
    resetMemory,
  };
}
