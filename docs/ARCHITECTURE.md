# Krikbuzz Live — Architecture Notes

This document outlines the core engineering decisions behind Krikbuzz Live's real-time delivery, AI integration, and abuse protection.

---

## 1. Gapless Reconnect Replay (`since=<seq>` + Temporary Live Buffer)

Mobile networks frequently drop and reconnect. To guarantee zero missed or out-of-order ball events without hammering PostgreSQL:

1. **Monotonic Sequence Numbers (`seq`)**: Every ball event persisted for a match receives a strictly increasing integer `seq` (`1, 2, 3, ...`). The client tracks `lastSeq` locally.
2. **Reconnect Handshake**: On connect or reconnect, the client opens `/ws?matchId=<id>&since=<lastSeq>` (or falls back to `GET /api/matches/:id/balls?since=<lastSeq>`).
3. **Replay & Live Buffer Bridge**:
   - While the server queries PostgreSQL for events with `seq > since`, incoming live events from Redis Pub/Sub are held in a **temporary per-connection live buffer**.
   - Once the DB catch-up batch is sent, the server flushes the temporary live buffer (deduplicating any event with `seq <= lastSentSeq`), then transitions the socket to direct live streaming.
   - This eliminates the race window between the DB snapshot and live Pub/Sub subscription.

---

## 2. Non-Blocking AI Commentary

Live ball updates must reach clients in under a second; LLM latency (500ms–2s+) must never block the critical path.

1. **Critical Path**: `Ball Simulator -> PostgreSQL -> Redis Pub/Sub -> WebSocket Hub -> Client` completes immediately with deterministic score, over, and ball metadata.
2. **Async Worker**: After persisting the ball, the simulator enqueues/fires an asynchronous LLM commentary job off the request/tick loop.
3. **Late-Bound Enrichment**: When the LLM returns the generated commentary snippet, the worker updates the ball record in PostgreSQL and publishes a `commentary.created` event (keyed by `matchId` and `seq`) to Redis Pub/Sub so connected clients smoothly hydrate the ball card in place.

---

## 3. Grounded "Ask the Match" (Deterministic SQL Fact Sheet -> LLM)

To prevent hallucinated scores, strike rates, or player stats in `/api/matches/:id/ask`:

1. **Deterministic Fact Extraction**: Before calling the LLM, the backend runs parameterized SQL/Prisma aggregations against PostgreSQL to build a compact, authoritative **Match Fact Sheet** (current score, run rate, recent overs, top batters/bowlers, partnership, and match status).
2. **Strict Prompt Grounding**: The LLM receives *only* the user's question and the SQL-derived fact sheet, instructed to answer strictly from the provided facts and state clearly when a requested stat is not present.
3. **Zero Unverified Math**: Derived totals and rates are computed in SQL/TypeScript before reaching the prompt.

---

## 4. Chat Rate Limiting & AI Moderation

Fan chat (`POST /api/matches/:id/chat`) is protected in two stages before broadcast:

1. **Rate Limiting (5 msgs / 10s)**:
   - A Redis sliding-window or fixed-window counter keyed by `userId` (and/or `matchId`) enforces a maximum of **5 messages per 10 seconds**.
   - Requests exceeding the limit are rejected immediately with `HTTP 429 Too Many Requests`.
2. **Synchronous AI Moderation (HTTP 422)**:
   - Messages passing the rate limit are checked by a fast LLM/moderation classifier for spam, hate speech, or harassment.
   - Flagged messages are rejected with `HTTP 422 Unprocessable Entity` and never persisted or published to Redis Pub/Sub.
   - Clean messages are saved to PostgreSQL and broadcast to the match room via Redis Pub/Sub -> `/ws`.
