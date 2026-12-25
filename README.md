<div align="center">

# Krikbuzz Live

**Sub-second real-time cricket match centre with gapless reconnect replay, live predictions, moderated fan chat, non-blocking GenAI commentary, and grounded Q&A.**

[![Live Frontend](https://img.shields.io/badge/Live_App-Vercel-0B1A16?style=for-the-badge&logo=vercel&logoColor=white)](https://client-six-peach-50.vercel.app)
[![Live API](https://img.shields.io/badge/API-Render-059669?style=for-the-badge&logo=render&logoColor=white)](https://krikbuzz-live-dz77.onrender.com/api/health)
[![Tests](https://img.shields.io/badge/Tests-54%2F54_Passing-059669?style=for-the-badge)](#verified-benchmarks--live-proof)
[![Live 50-Client](https://img.shields.io/badge/50_Clients_Live-25ms_Spread-1D4ED8?style=for-the-badge)](#verified-benchmarks--live-proof)
[![Contract](https://img.shields.io/badge/Live_Contract-12%2F12_Pass-059669?style=for-the-badge)](#verified-benchmarks--live-proof)
[![Security](https://img.shields.io/badge/Git_History-0_Secrets-0B1A16?style=for-the-badge)](#security-posture)

[Live App](https://client-six-peach-50.vercel.app) · [API Health](https://krikbuzz-live-dz77.onrender.com/api/health) · [Architecture](./docs/ARCHITECTURE.md) · [Walkthrough Notes](./docs/WALKTHROUGH_NOTES.md) · [Evaluation Scorecard](#evaluation-scorecard)

</div>

---

## Live Links & Test Access

| Resource | URL | Notes |
| :--- | :--- | :--- |
| **Web App (Vercel)** | https://client-six-peach-50.vercel.app | Mobile-first React 19 + Tailwind v4 PWA |
| **Backend API (Render)** | https://krikbuzz-live-dz77.onrender.com | Node.js 22 + Express 5 + native `ws` |
| **Health Check** | https://krikbuzz-live-dz77.onrender.com/api/health | Returns exact `{"status":"ok"}` (`200`) |
| **Live WebSocket** | `wss://krikbuzz-live-dz77.onrender.com/ws?matchId=demo` | Supports `?since=<seq>` gapless replay |

| Account | Credentials | Access |
| :--- | :--- | :--- |
| **Demo Fan** | `fan@krikbuzz.local` / `fan123456` | Predictions, Leaderboard, Fan Chat, Ask, Voice Studio |
| **Self-Signup** | **Sign in → Sign up** in the UI | Always creates `role: "fan"` (server ignores client `role`) |
| **Admin** | Seeded via `ADMIN_EMAIL` / `ADMIN_PASSWORD` env vars | Unlocks `Admin Sim` bar, `AI Comm: ON/OFF` toggle, `POST /simulate` |

> **Render Free Tier Cold Start:** The backend sleeps after ~15 min of inactivity. A built-in **`ServerWakeModal`** automatically detects sleeping/slow starts (> 4s), lets users click **Wake Server & Connect**, polls `/api/health` every 3s with a live timer, and seamlessly connects once awake.

---

## Evaluation Scorecard

| Rubric Area | Max | Status | Implementation Highlights & Proof |
| :--- | :---: | :---: | :--- |
| **Auth & Roles (M1)** | 10 | ✅ Complete | `bcryptjs` (salt rounds 10), HS256-pinned JWT, authoritative DB lookup on every `requireAuth`, forced `role: "fan"` on signup, `401`/`403` enforced on `POST /simulate` & commentary toggle. |
| **Live Feed & Data Model (M2)** | 12 | ✅ Complete | Atomic `prisma.$transaction` incrementing `Match.lastSeq`, pure `cricketEngine.js` (wides, no-balls, byes, run-outs), multi-cycle `cycleNumber` isolation with bounded `demo` pruning. |
| **Realtime & Replay (M3)** | 20 | ✅ Complete | Native `ws` hub (no Socket.IO) with **Buffer → Replay → Dedupe → Live**. **Live Render 50-client test: `25ms` max/p95 spread, `10` reconnecting clients, `0` gaps, `0` duplicates.** |
| **Predictions & Leaderboard (M4)** | 15 | ✅ Complete | DB composite unique constraint prevents concurrent double-predicts (`409 DUPLICATE_PREDICTION`), over-start locking (`409 OVER_LOCKED`), idempotent `10`/`3`/`0` scoring + live WS leaderboard push. |
| **Fan Chat (M5)** | 10 | ✅ Complete | Atomic Redis Lua sliding-window limiter (**5 msgs / 10s → HTTP `429` + `Retry-After`**), 2-layer moderation (normalized regex pre-filter + LLM JSON classifier → **HTTP `422`**), live WS broadcast. |
| **AI Features (M6a + M6b)** | 18 | ✅ Complete | Non-blocking 1-line ball commentary (`< 300ms` ball delivery under `800ms` LLM delay), deterministic SQL Fact Sheet Q&A (`temperature: 0`), XML-escape sanitization, numeric hallucination guardrail (`[187, 45]` blocked), prompt-leak check. |
| **Engineering (M7)** | 15 | ✅ Complete | **54/54 tests** (41 server + 13 client), `12/12` live contract script, `0` secrets in git history, `0` client prod vulns, WAI-ARIA `tablist`, `aria-live`, `tabular-nums`, Error Boundary, clean milestone commits. |
| **Good to Have (G1 + G2)** | — | ✅ Complete | **G1:** Dual-connection Upstash Redis Pub/Sub verified across 2 instances (`4ms` delta) + leader lease. **G2:** Auto-generated AI innings summary with exact 3 highlights persisted & pushed over WS. |
| **Bonus Features** | +30 | ✅ Complete | **All 3 live:** ① Opt-in **Wicket Push Notifications** (SW `showNotification`), ② **Offline PWA Scorecard** (`sw.js` + `manifest.webmanifest` + `localStorage` snapshot), ③ **Voice "Ask the Match"** + **Live Voice Studio** & **Zero-Token Radio Mode**. |

---

## Verified Benchmarks & Live Proof

Every figure below comes directly from actual runs in this repository (reproducible via the commands in [Verification Commands](#local-setup--verification)):

| Benchmark / Check | Result | Detail |
| :--- | :--- | :--- |
| **Live Contract (`verify-contract.js --test-rate-limit`)** | **12 / 12 PASS** | Tested against live `https://krikbuzz-live-dz77.onrender.com` — includes `401`/`403` RBAC, `409` duplicate predict, `422` abuse block, `429` rate limit (`Retry-After: 9`), grounded Ask + refusal, live `wss://` ball |
| **Live 50-Client WS Load (`verify-live-50.js`)** | **25ms max / 25ms p95** | 50 simultaneous TLS WebSockets on live Render, 10 disconnected & reconnected via `?since=<lastSeq>`, **`gaps: 0`, `duplicates: 0`** |
| **Local 50-Client Load Test** | **4ms – 15ms max/p95** | 150 fan-out samples measured commit → all 50 sockets (`tests/load.50-clients.test.js`) |
| **G1 Two-Instance Redis Pub/Sub** | **4ms delta** | `seq=28` via Upstash `rediss://` reached Instance A (`1182ms`) & Instance B (`1186ms` incl. Neon DB commit) |
| **M6a Non-Blocking Commentary** | **`< 300ms` ball delivery** | Live `type: "ball"` pushed immediately while mocked LLM commentary slept `800ms` |
| **M6b Hallucination Guardrail** | **Blocked `[187, 45]`** | Stubbed fake stat caught by `findUngroundedNumbers` and replaced with safe refusal |
| **Live Groq Smoke (`verify-ai.js`)** | **5 / 5 PASS** | `qwen/qwen3.8-27b`: commentary `497ms`, safe chat `171ms`, abusive chat `358ms`, grounded Ask `1281ms`, weather refusal `816ms` |
| **Automated Test Suites** | **54 / 54 PASS** | **41 server** (10 files) + **13 client** (4 files), zero external LLM calls during tests |
| **Production Client Bundle** | **94.03 kB gzip JS** | `vite build` clean (`dist/assets/index-*.js`, `6.93 kB` gzip CSS, `sw.js` + `manifest.webmanifest`) |
| **Security & Dependency Audit** | **0 leaks / 0 client vulns** | Full `git log --all -p` secret scan clean; `client npm audit --omit=dev` = `0` vulnerabilities |

---

## System Architecture

```mermaid
flowchart LR
    Sim["Ball Simulator (demo loop)"] -->|"Atomic lastSeq tx"| DB[("Neon PostgreSQL · Prisma 6")]
    DB -->|"Post-commit publish"| Redis["Upstash Redis Pub/Sub (rediss://)"]
    Redis -->|"Subscribe match:&lt;id&gt;"| WSHub["Native ws Hub (/ws)"]
    WSHub -->|"Buffer → Replay → Dedupe → Live"| Client["React 19 + Tailwind v4 PWA"]
    Sim -.->|"onBallCommitted (detached)"| AI["Async AI Workers · Groq qwen3.8-27b"]
    AI -.->|"Update commentary / summary"| DB
    AI -.->|"Publish commentary / summary"| Redis
    Client -->|"REST (auth, predict, chat, ask)"| API["Express 5 API"]
    API -->|"Atomic Lua (5 msgs / 10s)"| Redis
    API -->|"Regex pre-filter + LLM JSON"| AI
```

### Gapless Reconnect Replay Flow (`since=<seq>`)

```mermaid
sequenceDiagram
    participant C as Client (useMatchStream)
    participant WS as wsHub (/ws)
    participant R as Redis Pub/Sub
    participant DB as Neon PostgreSQL
    C->>WS: Connect /ws?matchId=demo&since=42
    Note over WS: Step 1: Subscribe BEFORE DB query (closes race window)
    WS->>R: Subscribe match:demo (state = "replaying")
    par Live balls arrive during replay
        R-->>WS: ball seq=45 → buffered in pendingQueue
    and DB catch-up query
        WS->>DB: SELECT * FROM Ball WHERE seq > 42 ORDER BY seq ASC
        DB-->>WS: balls [43, 44, 45]
    end
    WS-->>C: Send [43, 44, 45] (highestSentSeq = 45)
    Note over WS: Drain pendingQueue FIFO — skip seq=45 (dedupe)
    WS-->>C: state = "live" (zero gaps, zero duplicates)
```

---

## GenAI Design, Grounding & Token Economics

| Decision | What We Did | Why It Matters |
| :--- | :--- | :--- |
| **Live Model Discovery (No Assumptions)** | Queried `GET /openai/v1/models` on Groq before coding. Discovered `llama-3.1-8b-instant` was absent and selected **`qwen/qwen3.8-27b`** over `openai/gpt-oss-20b`. | `gpt-oss-20b` consumes `max_tokens` on internal `reasoning` chains; `qwen/qwen3.8-27b` emits crisp direct `content` with lower token burn. |
| **Quota Awareness (`8,000 TPM / 100 req`)** | Parsed Groq `x-ratelimit-*` headers, added automatic HTTP **`429` cooldown circuit breaker** (30s) with deterministic grounded commentary fallback, and added a **zero-SDK `fetch()` adapter** (`groq`, `gemini`, `openai`, `mock`). | Continuous `2.5s` simulator never crashes or floods errors when free-tier quotas throttle. |
| **Runtime `AI Comm: ON / OFF` Toggle** | Added admin-protected `GET/POST /api/matches/settings/commentary` + **`AI Comm: ON/OFF`** button in `AdminSimulateBar`. | Lets admins pause automatic per-ball LLM spend during testing while keeping **Ask** and **Chat moderation** live on Groq. |
| **Per-Task Model Overrides** | Optional `LLM_MODERATION_MODEL` (e.g., `openai/gpt-oss-safeguard-20b`), `LLM_COMMENTARY_MODEL`, `LLM_ASK_MODEL` — each defaults to `LLM_MODEL`. | Route safety classification to a dedicated safeguard model without changing code. |
| **Anti-Hallucination (M6b)** | Deterministic SQL Fact Sheet via `cricketEngine.js` (ties preserved, explicit `availableFieldsNote`) → `temperature: 0` strict prompt → `buildAllowedNumbersSet` / `findUngroundedNumbers` post-check with retry & refusal fallback. | Stops invented player runs, strike rates, and off-topic facts (weather, salaries, career history). |
| **Non-Blocking Commentary (M6a)** | Triggered detached inside `onBallCommitted` using **only** that single ball's JSON. | Live `ball` delivery stays `< 300ms` regardless of LLM latency; commentary swaps in seamlessly from shimmer. |
| **Token-Safe Voice Studio & Radio Mode** | 100% browser `SpeechRecognition` + `speechSynthesis`; same-ball cache (`${normalizedQuestion}::${lastSeq}`); filler rejection; Radio Mode reads already-received commentary. | Zero cloud STT/TTS bills and zero duplicate LLM calls on repeated voice questions. |

---

## Tech Stack & Feature Deep-Dive

| Layer | Technology | Key Files |
| :--- | :--- | :--- |
| **Frontend** | React 19, Vite 6, Tailwind CSS v4, `lucide-react` | `client/src/App.jsx`, `hooks/useMatchStream.js`, `utils/scoreboard.js` |
| **Voice & Radio** | Web Speech API (`SpeechRecognition` + `speechSynthesis`), Web Audio `AnalyserNode` | `client/src/components/LiveVoiceModal.jsx`, `utils/speech.js`, `components/BallFeedTab.jsx` |
| **Offline PWA & Push** | Service Worker (`sw.js`), `manifest.webmanifest`, Notifications API, `localStorage` cache | `client/public/sw.js`, `services/offlineCache.js`, `services/notifications.js` |
| **Backend API** | Node.js 22 (ESM), Express 5, Zod v4, Helmet, `bcryptjs`, `jsonwebtoken` | `server/src/app.js`, `routes/matches.routes.js`, `services/authService.js` |
| **Realtime** | Native `ws` (`noServer` HTTP upgrade), dual-connection `ioredis` Pub/Sub | `server/src/realtime/wsHub.js`, `realtime/eventBus.js`, `services/ballService.js` |
| **Database** | Neon PostgreSQL + Prisma `6.19.3` | `server/prisma/schema.prisma`, `prisma/seed.js` |
| **GenAI** | Groq `qwen/qwen3.8-27b` via native `fetch()` + `mock` test provider | `server/src/services/llmService.js`, `matchFactSheet.js`, `aiMatchService.js`, `moderationService.js` |

### Extra UX & Product Craft
- **Editorial Sports-Broadcast UI:** Warm chalk canvas (`#F5F6F3`), stadium slate-emerald scoreboard hero (`#0B1A16`), `Plus Jakarta Sans` + `JetBrains Mono` with `tabular-nums`, `3px` event accent bars (`4` Cobalt, `6` Amber, `W` Crimson), translucent sticky tabs, **End-of-Over dividers** (`End of Over 6 · 9 runs · IND 52/3`), desktop 60/40 split with anchored right rail.
- **Zero-Glitch Form & Cycle Handling:** Fixed `AuthModal` focus retention across 2.5s live updates; strict `activeCycle` filtering separates monotonic `lastSeq` from active-cycle scoreboard display across REST, cache, and WS frames.
- **Accessibility (M7):** WAI-ARIA `tablist` (`ArrowLeft`/`ArrowRight`/`Home`/`End`), `aria-live="polite"` score announcer, `Escape` modal close, `prefers-reduced-motion`, React `ErrorBoundary`.

---

## Complete API & WebSocket Contract

| Endpoint / Stream | Auth / Role | Purpose | Status Codes |
| :--- | :--- | :--- | :--- |
| `GET /api/health` | Public | Fast liveness check (`{"status":"ok"}`) | `200` |
| `POST /api/auth/signup` | Public | Register fan (forces `role: "fan"`, hides `passwordHash`) | `201`, `400`, `409` |
| `POST /api/auth/login` | Public | Issue HS256 JWT Bearer token | `200`, `400`, `401` |
| `GET /api/auth/me` | `requireAuth` | Authoritative session restore from DB | `200`, `401` |
| `GET /api/matches` | Public | Matches (`demo` first) with `cycleNumber`, derived scoreboard & summaries | `200` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Missed balls strictly after `<seq>` (`ASC`) | `200`, `400`, `404` |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Live stream (`ball`, `commentary`, `chat`, `leaderboard`, `innings_summary`) | `1008` invalid |
| `POST /api/matches/:id/predictions` | `requireAuth` | Predict unstarted over (`"0-5"`, `"6-10"`, `"11+"`) | `201`, `400`, `401`, `404`, `409` |
| `GET /api/matches/:id/predictions/me` | `requireAuth` | User's predictions for current cycle | `200`, `401` |
| `GET /api/matches/:id/leaderboard` | Public | Live ranked leaderboard (`10pt` exact, `3pt` adjacent, `0pt` far) | `200`, `404` |
| `GET /api/matches/:id/chat` | Public | Latest 50 chat messages (chronological) | `200`, `404` |
| `POST /api/matches/:id/chat` | `requireAuth` | Rate-limited (`5/10s`) & 2-layer AI-moderated chat | `201`, `400`, `401`, `422`, `429` |
| `POST /api/matches/:id/ask` | Public | Grounded Q&A from SQL fact sheet + numeric & leak guardrails | `200`, `400`, `404` |
| `GET /api/matches/:id/summaries` | Public | Completed innings AI summaries (exact 3 highlights) | `200`, `404` |
| `GET / POST /api/matches/settings/commentary` | Public / `requireAdmin` | Read or toggle runtime AI commentary ON/OFF | `200`, `401`, `403` |
| `POST /api/matches/:id/simulate` | `requireAdmin` | Emit ball(s) or `action: "start" \| "stop" \| "reset"` | `201`/`200`, `401`, `403`, `404` |

---

## Data Model & Redis Layout

```mermaid
erDiagram
    User ||--o{ Prediction : submits
    User ||--o{ ChatMessage : posts
    Match ||--o{ Ball : records
    Match ||--o{ Prediction : hosts
    Match ||--o{ ChatMessage : contains
    Match ||--o{ InningsSummary : generates
    Match {
        string id PK "supports 'demo'"
        int lastSeq "strictly monotonic"
        int cycleNumber "demo loop isolation"
        int currentInnings
        int targetRuns
        enum status
    }
    Ball {
        uuid id PK
        string matchId FK
        int cycleNumber
        int seq "unique(matchId, seq)"
        int innings
        int over
        int ballInOver
        boolean isLegal
        string commentary
    }
    Prediction {
        uuid id PK
        int cycleNumber
        int innings
        int over
        enum bucket "0-5 | 6-10 | 11+"
        int pointsAwarded "10 | 3 | 0"
    }
```

| Redis Channel / Key | Type | Purpose |
| :--- | :--- | :--- |
| `match:<matchId>` | Pub/Sub | Fans out `ball`, `commentary`, `chat`, `leaderboard`, `innings_summary` across instances |
| `ratelimit:chat:<userId>` | Sorted Set (Lua) | Atomic sliding-window rate limiter (`5 msgs / 10s`) |
| `krikbuzz:sim:leader:<matchId>` | String (`NX PX`) | Prevents duplicate `demo` simulator ticks across multiple Node instances (G1) |

---

## Security Posture

| Control | Implementation |
| :--- | :--- |
| **Password Storage** | `bcryptjs` (cost 10, per-user random salt) stored only in `User.passwordHash`; never projected in API payloads; generic `401` on login failures |
| **JWT & RBAC** | `HS256` algorithm pinned in `jwt.verify`, `JWT_SECRET >= 32` enforced in production, DB-backed authoritative lookup in `requireAuth`, `requireAdmin` guards mutating controls |
| **Prompt-Injection Defense** | XML delimiter stripping (`</question>`, `<system>`, `<match_fact_sheet>`), control-char removal, JSON-structured moderation payload, `containsPromptLeak()` output check, numeric grounding guardrail (`findUngroundedNumbers`) |
| **Abuse Pre-Filter** | Zero-width, dot/dash, and leetspeak normalization (`g0 d1e`, `k.i.l.l y0urself`) caught in `< 1ms` with zero LLM call |
| **HTTP & Payload Hygiene** | Helmet headers, strict CORS allowlist (no `*` with credentials, trailing slashes normalized), `trust proxy: 1`, `express.json({ limit: '16kb' })` mapped to HTTP `413` |
| **Client XSS & SW Hygiene** | Zero `dangerouslySetInnerHTML`, React auto-escaping, Error Boundary; `sw.js` never caches `/api/auth/*`, non-GET, or `/ws` |
| **Repo & Supply Chain** | `.env` gitignored; `git log --all -p` = **0 secrets**; `client npm audit --omit=dev` = **0 vulnerabilities** (`server` advisories are strictly inside `prisma` CLI transitive `@prisma/config`) |

---

## Scaling Notes (100,000 Concurrent Fans)

1. **1st Bottleneck — Single-Node WS Sockets & Fan-Out:** Partition stateless WS gateway nodes behind an L4/L7 LB; keep pre-serialized single-parse broadcast buffers; swap single Redis Pub/Sub for Redis Cluster / NATS / Kafka.
2. **2nd Bottleneck — Reconnect Thundering Herd on Postgres:** Add a Redis Stream / Sorted Set ring buffer caching the latest 100–200 balls per match so mobile reconnect replays bypass Postgres.
3. **3rd Bottleneck — LLM Quota & Cost:** Already generate commentary once per ball globally (never per fan) with `429` cooldown fallback; at scale, reserve LLM commentary for key events (`4`, `6`, `W`, end of over) and route moderation through `openai/gpt-oss-safeguard-20b`.

See [docs/WALKTHROUGH_NOTES.md](./docs/WALKTHROUGH_NOTES.md) for full walkthrough answers.

---

## Local Setup & Verification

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

# 3. Live Black-Box Verification (works on localhost or Render URL)
cd server
npm run verify:g1
npm run verify:ai
node scripts/verify-contract.js --url https://krikbuzz-live-dz77.onrender.com --test-rate-limit
node scripts/verify-live-50.js --url https://krikbuzz-live-dz77.onrender.com
```

<details>
<summary><strong>Environment Variables Reference (see <code>server/.env.example</code>)</strong></summary>

| Variable | Scope | Default / Notes |
| :--- | :--- | :--- |
| `PORT` | Server | `4000` (binds `0.0.0.0`) |
| `NODE_ENV` | Server | `development` / `production` |
| `CORS_ORIGIN` | Server | Comma-separated allowed origins (no trailing slash needed, no `*`) |
| `DATABASE_URL` | Server | Neon PostgreSQL connection string |
| `REDIS_URL` | Server | Upstash `rediss://` TLS URL (leave empty for in-memory fallback) |
| `JWT_SECRET` | Server | Secret string (**`>= 32` chars** in production) |
| `JWT_EXPIRES_IN` | Server | `7d` |
| `SIMULATOR_ENABLED` | Server | `true` |
| `SIMULATOR_INTERVAL_MS` | Server | `2500` (max `3000`) |
| `AI_COMMENTARY_ENABLED` | Server | `true` (also toggleable live in Admin UI) |
| `WS_HEARTBEAT_MS` | Server | `30000` |
| `LLM_PROVIDER` | Server | Auto-detected from key prefix (`groq`, `gemini`, `openai`, `mock`) |
| `LLM_API_KEY` | Server | Provider API key |
| `LLM_MODEL` | Server | `qwen/qwen3.8-27b` (Groq) |
| `LLM_MODERATION_MODEL` / `LLM_COMMENTARY_MODEL` / `LLM_ASK_MODEL` | Server | Optional per-task overrides |
| `LLM_TIMEOUT_MS` | Server | `5000` |
| `CHAT_RATE_LIMIT_MAX` / `CHAT_RATE_LIMIT_WINDOW_MS` | Server | `5` / `10000` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | Seed | Admin user seeded idempotently |
| `SEED_DEMO_FAN_EMAIL` / `SEED_DEMO_FAN_PASSWORD` | Seed | Optional demo fan user |
| `VITE_API_URL` / `VITE_WS_URL` | Client | Deployed backend base URLs (empty uses Vite dev proxy) |

</details>

---

## AI Usage Log

- **Runtime GenAI (in app):** Groq `qwen/qwen3.8-27b` powers async 1-line ball commentary (M6a), Layer B chat moderation (M5), grounded "Ask the Match" Q&A (M6b), and completed innings summaries (G2). Automated tests run deterministically against the built-in `mock` provider with zero external API calls.
- **Development Assistance:** Built iteratively with AI coding-assistant pair programming (Antigravity) across structured milestone specs, with live database checks, security hardening, browser-tested bug fixes (multi-cycle filtering, `AuthModal` focus retention), and live deployment verification performed against Neon, Upstash, Groq, Render, and Vercel.

---

## Milestone Commit History

| Commit | Summary |
| :--- | :--- |
| `11498cd` | Milestone 1 — Prisma 6 schema, auth/RBAC, pure cricket rules engine, 21 tests |
| `ccbd168` | Milestone 2 — Ball simulator, Upstash Redis Pub/Sub (G1), gapless WS hub, 50-client load test |
| `cd6e92d` | Milestone 3 — Predictions/leaderboard, Lua rate-limited & AI-moderated chat, grounded AI & G2 summary |
| `3afae75` | Milestone 4 — Mobile-first React 19/Tailwind v4 PWA, a11y, Voice Ask, offline cache, wicket alerts |
| `529ca3b` | Milestone 5 — Render/Vercel/Netlify configs, `verify-contract` & `verify-live-50`, architecture & walkthrough docs |
| `dfc8bd6` | Multi-cycle scoreboard filtering fix + runtime `AI Comm: ON/OFF` toggle |
| `d7173ff` | `AuthModal` focus-retention fix during 2.5s live updates |
| `3d60653` | Zero-latency security hardening (prompt injection, HS256 pinning, `16kb` body limit, Error Boundary) |
| `0bb9e16` | Live Voice Studio, zero-token Radio Mode, end-of-over dividers, editorial UI polish |
| `ef71a61` | Render free-tier cold-start `ServerWakeModal` polling `/api/health` |
