# Krikbuzz Live — Walkthrough Notes

Concise, codebase-grounded talking points for the three core technical walkthrough questions.

---

## 1. How a reconnecting fan gets missed balls

- **Server (`server/src/realtime/wsHub.js`):**
  1. On `/ws?matchId=<id>&since=<seq>`, the hub validates `matchId` and `since` (`1008` on invalid) and **subscribes to Redis `match:<id>` FIRST** before querying Postgres — closing the race window where a ball could slip between DB snapshot and live subscription.
  2. Each socket tracks `{ state: "replaying" | "live", pendingQueue, highestSentSeq }`. While querying Postgres (`seq > since ORDER BY seq ASC`), any incoming live Redis frame is buffered in `pendingQueue` (capped at 1,000 items).
  3. After replaying all DB balls, the server synchronously drains `pendingQueue` in FIFO order, skipping any `ball` with `seq <= highestSentSeq`, then flips `state = "live"`.
  4. `Match.lastSeq` is incremented atomically inside `prisma.$transaction` (`server/src/services/ballService.js`) and never resets on `demo` cycle rollovers, keeping `since=<seq>` strictly monotonic forever.
- **Client (`client/src/hooks/useMatchStream.js` & `wsClient.js`):**
  - Tracks `lastSeqRef` (persisted in `localStorage` via `offlineCache.js`) and reconnects with exponential backoff (`1s → 2s → 4s → 8s → 10s`) plus immediate recovery on the browser `"online"` event, always passing the latest `?since=${lastSeqRef.current}`.
  - On `cycleNumber` rollover, the client clears the displayed cycle balls cleanly while keeping `lastSeqRef` monotonic.
- **Proof:** Verified in `server/tests/ws.realtime-and-replay.test.js` (offline balls + concurrent live balls merged with zero gaps/duplicates) and `server/tests/load.50-clients.test.js` (10 of 50 clients disconnected, reconnected, and ended with exact identical sequences; **6ms** max/p95 fan-out).

---

## 2. How you stop the AI from inventing stats

- **Grounded "Ask the Match" (`server/src/services/matchFactSheet.js` & `aiMatchService.js`):**
  1. **Deterministic SQL Fact Sheet:** Before calling the LLM, the backend runs `cricketEngine.computeScoreboard` over Postgres `Ball` rows to build an authoritative JSON fact sheet (totals, full batter/bowler tables, top scorers & wicket-takers preserving ties, over-by-over breakdown, recent balls, and an explicit `availableFieldsNote` listing what does *not* exist).
  2. **Strict Prompt + `temperature: 0`:** The LLM receives only `<match_fact_sheet>` and `<question>` with explicit instructions never to use outside world knowledge and to refuse when data is missing. Empty matches short-circuit before calling the LLM.
  3. **Post-Generation Numeric Guardrail:** `buildAllowedNumbersSet(factSheet)` collects every number present in the fact sheet (plus trivial cricket constants like `0, 1, 2, 3, 4, 6, 10, 11, 20`). `findUngroundedNumbers(answer, allowed)` scans the LLM draft — if an ungrounded number appears, it retries once with an explicit correction prompt, and if still ungrounded, returns a safe deterministic refusal.
- **Single-Ball Grounded Commentary (M6a):**
  - Commentary receives **only** that single ball's JSON fields (never match totals or career stats) in a detached async hook so the live `ball` push stays `< 300ms` even under an `800ms` LLM delay.
- **Proof:** Verified in `server/tests/ai.commentary-ask-and-summary.test.js` (stubbed `"187 runs off 45 balls"` caught as `[187, 45]` and blocked) and live Groq `verify:ai` (weather question cleanly refused: *"The stored match data does not contain that information."*).

---

## 3. What breaks first at 100,000 fans (and how to scale)

1. **1st Bottleneck — Single-Node WebSocket Memory & Fan-Out:**
   - A single Node process holding 100k concurrent TLS WebSocket sockets hits OS file descriptor limits, RAM overhead, and single-thread event loop broadcast time across `rooms.get(matchId)`.
   - *Fix:* Deploy stateless horizontal WS gateway nodes behind an L4/L7 load balancer, keep pre-serialized single-parse JSON broadcast (already implemented in `wsHub.js`), partition fan-out with Redis Cluster / NATS / Kafka, and offload TLS termination to the edge.
2. **2nd Bottleneck — Reconnect Thundering Herd on PostgreSQL:**
   - If 30k mobile fans lose 4G simultaneously and reconnect with `?since=<seq>`, 30k parallel SQL queries hit Postgres at once.
   - *Fix:* Maintain a Redis Stream / Sorted Set ring buffer caching the last 100–200 balls per match so `since=<seq>` replays serve from memory instead of hitting Postgres, backed by read replicas for cold misses.
3. **3rd Bottleneck — LLM API Rate Limits & Cost:**
   - Observed directly on Groq `qwen/qwen3.8-27b`: `100` requests limit and `8,000` TPM burst cap.
   - *Fix:* Already generate commentary **once per ball globally** (never per fan) with an automatic HTTP `429` cooldown circuit-breaker and deterministic fallback. At massive scale, route chat moderation through a dedicated safety classifier (`LLM_MODERATION_MODEL=openai/gpt-oss-safeguard-20b`) behind the fast regex pre-filter, and restrict live LLM commentary calls to key moments (`4`, `6`, `W`, end of over).
- **Already Built for Multi-Instance Scale:**
  - Dual-connection Upstash Redis Pub/Sub verified across 2 instances (`verify:g1`: **4ms** fan-out delta).
  - Redis leader lease (`krikbuzz:sim:leader:demo`) prevents duplicate simulation ticks.
  - Bounded DB storage via `cycleNumber` pruning on `demo`.
