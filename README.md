# Krikbuzz Live

**Krikbuzz Live** is a mobile-first, real-time cricket match centre engineered for sub-second live score updates, gapless reconnect replay, live over predictions & leaderboards, rate-limited & AI-moderated fan chat, non-blocking AI commentary, and grounded "Ask the Match" Q&A.

## Live Links

- **Frontend (Vercel):** `https://<your-vercel-domain>.vercel.app` *(update after deploy)*
- **Backend API (Render):** `https://<your-render-service>.onrender.com` *(update after deploy)*
- **WebSocket Stream:** `wss://<your-render-service>.onrender.com/ws?matchId=demo` *(update after deploy)*

## Architecture

```mermaid
flowchart LR
    Sim["Ball Simulator (demo loop)"] -->|"Atomic seq tx"| DB[("Neon PostgreSQL (Prisma 6)")]
    DB -->|"Commit -> publish"| Redis["Upstash Redis Pub/Sub"]
    Redis -->|"Subscribe"| WSHub["Native ws Hub (/ws)"]
    WSHub -->|"Buffer → Replay → Dedupe → Live"| Client["React 19 + Tailwind v4 PWA"]
    Sim -.->|"onBallCommitted (detached)"| AI["Async AI Workers (Groq qwen3.8-27b)"]
    AI -.->|"Update commentary / summary"| DB
    AI -.->|"Publish commentary / summary"| Redis
    Client -->|"REST (chat, predict, ask)"| API["Express 5 API"]
    API -->|"Sliding-window Lua (5/10s)"| Redis
    API -->|"Layer A regex + Layer B LLM"| AI
```

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for deep technical details and [docs/WALKTHROUGH_NOTES.md](./docs/WALKTHROUGH_NOTES.md) for evaluator walkthrough talking points.

## Tech Stack & Engineering Decisions

| Layer | Choice | Why |
| :--- | :--- | :--- |
| **Frontend** | React 19 + Vite 6 + Tailwind CSS v4 | Fast mobile-first match centre with zero bulky UI framework overhead |
| **Backend** | Node.js 22 (ESM) + Express 5 + native `ws` | Native WebSocket upgrade hub on `/ws`, zero Socket.IO bloat |
| **Database** | PostgreSQL (Neon) + Prisma `6.19.3` | Atomic `Match.lastSeq` allocation, multi-cycle `cycleNumber` isolation, composite unique constraints |
| **Messaging & Rate Limits** | Redis (Upstash TLS `rediss://`) via `ioredis` | Dual-connection Pub/Sub (`pubClient`/`subClient`), Lua sliding-window rate limiter, simulator leader lease; in-memory fallback when unset |
| **AI / LLM** | Groq (`qwen/qwen3.8-27b`) via native `fetch()` | Low-token direct output (no verbose reasoning overhead), HTTP `429` cooldown circuit breaker, deterministic `mock` provider for tests |
| **Testing** | Vitest + Supertest + React Testing Library | 46 automated tests (37 server + 9 client) with zero external LLM calls |

## API & WebSocket Contract

| Endpoint / Stream | Auth / Role | Purpose | Status Codes |
| :--- | :--- | :--- | :--- |
| `GET /api/health` | Public | Fast liveness check (`{"status":"ok"}`) | `200` |
| `POST /api/auth/signup` | Public | Register user (always forces `role: "fan"`, ignores client role) | `201`, `400`, `409` |
| `POST /api/auth/login` | Public | Issue JWT Bearer token | `200`, `400`, `401` |
| `GET /api/auth/me` | `requireAuth` | Restore authenticated session from authoritative DB row | `200`, `401` |
| `GET /api/matches` | Public | List matches (`demo` first) with derived scoreboard & summaries | `200` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Fetch missed deliveries strictly after `<seq>` (`ASC`) | `200`, `400`, `404` |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Real-time stream with gapless Buffer → Replay → Dedupe → Live | `1008` invalid |
| `POST /api/matches/:id/predictions` | `requireAuth` | Predict next unstarted over (`"0-5"`, `"6-10"`, `"11+"`) | `201`, `400`, `401`, `404`, `409` |
| `GET /api/matches/:id/predictions/me` | `requireAuth` | Current user's predictions for active cycle | `200`, `401` |
| `GET /api/matches/:id/leaderboard` | Public | Ranked fan leaderboard (`10pt` exact, `3pt` adjacent, `0pt` far) | `200`, `404` |
| `GET /api/matches/:id/chat` | Public | Latest 50 fan chat messages (chronological) | `200`, `404` |
| `POST /api/matches/:id/chat` | `requireAuth` | Rate-limited (5/10s) & 2-layer AI-moderated fan chat | `201`, `400`, `401`, `422`, `429` |
| `POST /api/matches/:id/ask` | Public | Grounded Q&A from SQL fact sheet + numeric hallucination guardrail | `200`, `400`, `404` |
| `GET /api/matches/:id/summaries` | Public | Completed innings AI summaries with 3 highlights (G2) | `200`, `404` |
| `POST /api/matches/:id/simulate` | `requireAdmin` | Emit ball(s) or `action: "start" \| "stop" \| "reset"` | `201`/`200`, `401`, `403`, `404` |

## Bonus Features

- **Voice "Ask the Match":** Native browser `SpeechRecognition` / `webkitSpeechRecognition` (`en-IN`, interim transcript, auto-submit) + optional `speechSynthesis` read-aloud toggle.
- **Offline PWA Scorecard:** `manifest.webmanifest`, crisp SVG icons, production Service Worker (`public/sw.js`), and `localStorage` snapshot cache so offline reloads display the latest scorecard with sync timestamp.
- **Live Wicket Push Notifications:** Opt-in Notifications API + Service Worker `showNotification` triggered strictly on *live* wickets (never on historical replay).

## Local Development & Verification (Windows PowerShell)

```powershell
# 1. Server
cd server
npm install
npm run db:generate
npm run db:push
npm run db:seed
npm test
npm run dev

# 2. Client (new terminal)
cd client
npm install
npm test
npm run build
npm run dev

# 3. Live Black-Box Verification (against localhost or deployed URL)
cd server
npm run verify:g1
npm run verify:ai
npm run verify:contract -- --url http://localhost:4000
npm run verify:live50 -- --url http://localhost:4000
```

## Verified Benchmarks

- **Automated Tests:** **46/46 passing** (`37/37` server across 9 files + `9/9` client across 3 files).
- **2-Instance Redis Pub/Sub Scaling (G1):** `seq=28` delivered to Instance A (`1182ms`) and Instance B (`1186ms`) — **4ms** fan-out delta across Upstash Redis Pub/Sub.
- **50-Client Local Load Test:** **6ms** max / **6ms** p95 fan-out latency across 150 samples; 10 reconnecting clients ended with exact ordered, gap-free, duplicate-free `seq` sequences.
- **Non-Blocking AI Commentary (M6a):** Live `type: "ball"` delivered in **`< 300ms`** while an injected `800ms` LLM commentary task completed asynchronously.
- **Hallucination Guardrail (M6b):** Stubbed fake stat (`[187, 45]`) caught and blocked by `findUngroundedNumbers`.
- **Live Groq Check (`qwen/qwen3.8-27b`):** **5/5 passed** — commentary `497ms`, safe chat `171ms`, abusive chat `358ms`, grounded Ask `1281ms`, weather refusal `816ms`.

## Environment Variables

See [`server/.env.example`](./server/.env.example) for the complete reference:

- **Server:** `PORT`, `NODE_ENV`, `CORS_ORIGIN`, `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `SIMULATOR_ENABLED`, `SIMULATOR_INTERVAL_MS`, `WS_HEARTBEAT_MS`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`, `SEED_DEMO_FAN_EMAIL`, `SEED_DEMO_FAN_PASSWORD`
- **LLM:** `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_MODERATION_MODEL` (optional), `LLM_COMMENTARY_MODEL` (optional), `LLM_ASK_MODEL` (optional), `LLM_BASE_URL`, `LLM_TIMEOUT_MS`
- **Rate Limits:** `CHAT_RATE_LIMIT_MAX` (`5`), `CHAT_RATE_LIMIT_WINDOW_MS` (`10000`)
- **Client (Vite):** `VITE_API_URL`, `VITE_WS_URL`
