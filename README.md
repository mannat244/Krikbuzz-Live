# Krikbuzz Live

**Krikbuzz Live** is a mobile-first, real-time cricket match centre engineered for sub-second live score updates, gapless reconnect replay, live ball-by-ball predictions, moderated fan chat, and grounded AI commentary & Q&A.

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React (Vite + Tailwind CSS) | Mobile-first match centre UI, live scoreboard, chat, and predictions |
| **Backend** | Node.js (Express + TypeScript + `ws`) | REST API, WebSocket hub (`/ws`), and ball-by-ball simulation |
| **Database** | PostgreSQL (Prisma) | Persistent match state, ball events (`seq`), users, predictions, and chat |
| **Messaging & Cache** | Redis (Pub/Sub + Rate Limiting) | Cross-instance fan-out for live events and sliding-window chat rate limits |
| **AI / LLM** | Gemini / Groq LLM | Async ball commentary, chat moderation, and grounded match Q&A |

## Architecture

```mermaid
flowchart LR
    Sim["Ball Simulator"] -->|"Persist ball (seq)"| DB[("PostgreSQL (Prisma)")]
    Sim -->|"Publish event"| Redis["Redis Pub/Sub"]
    Redis -->|"Subscribe"| WSHub["WebSocket Hub (/ws)"]
    WSHub -->|"Sub-second push & replay"| Client["Mobile Client (React)"]
    Sim -.->|"Async job (non-blocking)"| LLM["Async LLM Worker"]
    LLM -.->|"Persist & publish commentary"| DB
    LLM -.->|"Publish commentary"| Redis
```

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for detailed design notes on gapless reconnect replay, non-blocking AI commentary, grounded Q&A, and chat moderation.

## API & WebSocket Contract

- [ ] `GET /api/health` — Service health and dependency readiness check
- [ ] `POST /api/auth/signup` — Register a new fan account
- [ ] `POST /api/auth/login` — Authenticate and issue JWT
- [ ] `GET /api/matches` — List active and upcoming matches
- [ ] `GET /api/matches/:id/balls?since=<seq>` — Fetch missed ball events after sequence `<seq>`
- [ ] `WS /ws?matchId=<id>&since=<seq>` — Real-time match stream with gapless reconnect replay
- [ ] `POST /api/matches/:id/predictions` — Submit a live prediction for the match/over
- [ ] `GET /api/matches/:id/leaderboard` — Retrieve match prediction leaderboard
- [ ] `POST /api/matches/:id/chat` — Post a fan chat message (rate-limited & AI-moderated)
- [ ] `POST /api/matches/:id/ask` — Ask the Match (grounded AI Q&A from SQL fact sheet)
- [ ] `POST /api/matches/:id/simulate` — Trigger/advance simulated ball-by-ball match events

## 5-Day Build Roadmap

- [ ] **Day 1: Foundation & Schema** — Initialize `/server` & `/client` projects, Prisma schema, Postgres/Redis setup, and `/api/health` + auth endpoints.
- [ ] **Day 2: Live Engine & Gapless WS** — Implement Ball Simulator, Redis Pub/Sub bridge, `/ws` hub with `since=<seq>` replay buffer, and `/api/matches/:id/balls`.
- [ ] **Day 3: Mobile Match Centre UI** — Build mobile-first React + Tailwind scoreboard, ball-by-ball timeline, and WebSocket reconnect hook.
- [ ] **Day 4: Predictions, Leaderboard & Moderated Chat** — Add live predictions, leaderboard scoring, Redis rate limiting (5 msgs / 10s), and AI chat moderation (HTTP 422).
- [ ] **Day 5: Grounded AI & Polish** — Wire async non-blocking LLM commentary worker, "Ask the Match" SQL fact-sheet Q&A, and end-to-end testing.
