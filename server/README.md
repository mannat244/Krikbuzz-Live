# Krikbuzz Live — Server

Node.js + TypeScript + Express + native `ws` backend for the Krikbuzz Live match centre.

## Planned Modules

- `src/routes/` — `health`, `auth`, `matches`, `predictions`, `leaderboard`, `chat`, `ask`, `simulate`
- `src/ws/` — Native `ws` hub, room subscriptions, and `since=<seq>` replay + live buffer
- `src/services/` — Ball simulator, Redis Pub/Sub & rate limiter, async LLM commentary worker, AI chat moderator, SQL fact-sheet builder
- `src/db/` — Prisma client and database helpers

## Setup Commands (to be added)

```bash
cd server
npm install
npx prisma migrate dev
npm run dev
```
