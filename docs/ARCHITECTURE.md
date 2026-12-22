# Krikbuzz Live — Architecture Notes

This document reflects the implemented architecture across `/server` and `/client`.

---

## 1. Module Topology

### Server (`/server/src`)
- `config/env.js` — Loads `server/.env` (fallback to root `.env`), validates with Zod v4, strips trailing slashes on `CORS_ORIGINS`, auto-detects LLM provider from key prefix, and supports optional per-task model overrides (`LLM_MODERATION_MODEL`, `LLM_COMMENTARY_MODEL`, `LLM_ASK_MODEL`).
- `config/prisma.js` — Singleton `PrismaClient` (v6.19.3) with `disconnectPrisma()`.
- `services/cricketEngine.js` — Pure, side-effect-free cricket rules, delivery accounting, scoreboard computation, prediction bucket mapping/scoring, `isOverLocked`, and `isOverComplete`.
- `services/ballSerializer.js` — Canonical JSON serializer shared across REST and `/ws`.
- `services/ballService.js` — Atomic `prisma.$transaction` `lastSeq` allocation, multi-cycle rollover & `demo` pruning (`cycleNumber <= newCycle - 2`), post-commit publish, and `onBallCommitted` hook registry.
- `services/simulatorService.js` — Weighted IND/AUS delivery generator, DB lineup hydration, chained `setTimeout` loop, and Redis leader lease (`krikbuzz:sim:leader:demo`).
- `realtime/eventBus.js` — Dual-connection `ioredis` adapter (`pubClient` / `subClient`, TLS-ready for `rediss://`) with automatic in-memory `EventEmitter` fallback.
- `realtime/wsHub.js` — Native `WebSocketServer({ noServer: true })` mounted on HTTP `upgrade` at `/ws` with ping/pong heartbeat cleanup.
- `services/predictionService.js` — Prediction locking (`409 OVER_LOCKED`), uniqueness (`409 DUPLICATE_PREDICTION`), idempotent auto-scoring, and leaderboard broadcast.
- `services/rateLimiter.js` — Atomic Lua sliding-window limiter (`5 / 10s`) reusing `pubClient`, with in-memory fallback.
- `services/moderationService.js` — Two-layer chat moderation (Layer A regex pre-filter + Layer B LLM JSON classifier).
- `services/chatService.js` — Rate limit → moderate → persist → broadcast (`type: "chat"`).
- `services/llmService.js` — Zero-SDK Node 22 `fetch()` LLM adapter (`groq`, `gemini`, `openai`, `mock`) with HTTP `429` cooldown tracking.
- `services/matchFactSheet.js` — Deterministic SQL fact sheet builder + `buildAllowedNumbersSet` / `findUngroundedNumbers` guardrail.
- `services/aiMatchService.js` — Non-blocking 1-line commentary (M6a), grounded Ask the Match (M6b), and G2 innings summaries.

### Client (`/client/src`)
- `services/apiClient.js` — Fetch wrapper attaching Bearer token and normalizing structured `ApiError` (`status`, `code`, `reason`, `retryAfter`).
- `services/wsClient.js` — Exponential backoff (`1s → 10s`) WebSocket client with `online`/`offline` listeners and automatic `https → wss` derivation.
- `services/offlineCache.js` — Versioned `localStorage` snapshot cache for instant boot & offline PWA viewing.
- `services/notifications.js` — Opt-in Notification permission & SW `showNotification` helper.
- `utils/scoreboard.js` — Pure client mirror of `cricketEngine.js` for `< 16ms` score updates.
- `hooks/useMatchStream.js` — Single source of truth for hydration, gapless reconnect, dedupe, cycle rollover, and live wicket events.
- `public/sw.js` — Production-only Service Worker (`Network-First` for `/api/matches`, `Cache-First` for static assets, app-shell fallback for offline navigation; never caches `/api/auth/*`, non-GET, or `/ws`).

---

## 2. Database Schema & Multi-Cycle Safety

Prisma 6.19.3 models on Neon PostgreSQL:
- `User` (`email` unique lowercase, `role: fan | admin`)
- `Match` (string `id`, supports `"demo"`, `lastSeq`, `cycleNumber`, `targetRuns`, `status`)
- `Ball` (`cycleNumber`, `@@unique([matchId, seq])`, `@@index([matchId, innings, over])`, `@@index([matchId, cycleNumber, seq])`)
- `Prediction` (`cycleNumber`, `@@unique([matchId, cycleNumber, userId, innings, over])`)
- `ChatMessage` (`@@index([matchId, createdAt])`)
- `InningsSummary` (`cycleNumber`, `@@unique([matchId, cycleNumber, innings])`)

`Match.lastSeq` is **never** reset back to `0` across demo loop rollovers so client `since=<seq>` cursors stay strictly monotonic forever. When `demo` reaches `cycleNumber >= 3`, old balls and summaries with `cycleNumber <= newCycleNumber - 2` are pruned to keep storage bounded.

---

## 3. Redis Channels & Keys

| Pattern | Purpose |
| :--- | :--- |
| `match:<matchId>` (Pub/Sub channel) | Broadcasts `ball`, `commentary`, `chat`, `leaderboard`, `innings_summary` |
| `ratelimit:chat:<userId>` (Sorted Set) | Atomic Lua sliding window (5 messages per 10s) |
| `krikbuzz:sim:leader:<matchId>` (String PX) | Leader lease preventing duplicate demo ticks across multiple instances (G1) |

---

## 4. Gapless Reconnect Replay (`since=<seq>`)

1. Client connects to `/ws?matchId=<id>&since=<lastSeq>`.
2. Server **subscribes FIRST** to `eventBus` (`match:<id>`) before querying PostgreSQL.
3. While `client.state === "replaying"`, live events pushed from Redis are appended to `client.pendingQueue` (capped at `1000` items).
4. Server queries `Ball` where `seq > since ORDER BY seq ASC` and sends them while updating `client.highestSentSeq`.
5. Server synchronously drains `pendingQueue` in FIFO order, skipping any `ball` with `seq <= highestSentSeq` (deduplication), clears the queue, and flips `client.state = "live"`.
