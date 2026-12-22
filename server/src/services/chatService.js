import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/errors.js';
import { requireMatch } from './ballService.js';

function serializeChatMessage(msg) {
  return {
    id: msg.id,
    matchId: msg.matchId,
    userId: msg.userId,
    userName: msg.userName,
    text: msg.text,
    createdAt: msg.createdAt.toISOString(),
  };
}

/**
 * Post a rate-limited, moderated fan chat message and broadcast over eventBus.
 */
export async function postChatMessage(
  matchId,
  user,
  text,
  {
    eventBus,
    rateLimiter,
    moderationService,
    maxPerWindow = env.CHAT_RATE_LIMIT_MAX,
    windowMs = env.CHAT_RATE_LIMIT_WINDOW_MS,
  }
) {
  await requireMatch(matchId);

  // Step 1: Rate limit FIRST (prevents abusive floods from burning LLM quota).
  const rateKey = `ratelimit:chat:${user.id}`;
  const limit = await rateLimiter.checkAndConsume(rateKey, maxPerWindow, windowMs);
  if (!limit.allowed) {
    throw new AppError(
      `Rate limit exceeded. Max ${maxPerWindow} messages per ${Math.round(windowMs / 1000)} seconds.`,
      429,
      'RATE_LIMIT_EXCEEDED',
      { retryAfterSeconds: limit.retryAfterSeconds }
    );
  }

  // Step 2: Two-layer moderation (HTTP 422 on abuse).
  const moderation = await moderationService.moderateMessage(text);
  if (!moderation.allowed) {
    throw new AppError('Message blocked by moderation.', 422, 'MODERATION_BLOCKED', {
      reason: moderation.reason,
    });
  }

  // Step 3: Persist and broadcast.
  const created = await prisma.chatMessage.create({
    data: {
      matchId,
      userId: user.id,
      userName: user.name,
      text,
    },
  });

  const message = serializeChatMessage(created);

  if (eventBus) {
    await eventBus.publish(
      `match:${matchId}`,
      JSON.stringify({
        type: 'chat',
        ...message,
      })
    );
  }

  return message;
}

/**
 * Fetch the latest chat messages for a match, ordered oldest-to-newest.
 */
export async function getRecentChatMessages(matchId, limit = 50) {
  await requireMatch(matchId);
  const safeLimit = Math.min(Math.max(1, limit), 100);

  const rows = await prisma.chatMessage.findMany({
    where: { matchId },
    orderBy: { createdAt: 'desc' },
    take: safeLimit,
  });

  return rows.reverse().map(serializeChatMessage);
}
