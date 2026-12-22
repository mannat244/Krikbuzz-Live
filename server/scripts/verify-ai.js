import { env } from '../src/config/env.js';
import { disconnectPrisma, prisma } from '../src/config/prisma.js';
import { createAiMatchService } from '../src/services/aiMatchService.js';
import { createLlmService } from '../src/services/llmService.js';
import { createModerationService } from '../src/services/moderationService.js';

async function timed(label, fn) {
  const start = Date.now();
  const result = await fn();
  return { label, elapsedMs: Date.now() - start, result };
}

function pause(ms = 1200) {
  return new Promise((r) => setTimeout(r, ms));
}

async function run() {
  if (env.LLM_PROVIDER === 'mock' || !env.LLM_API_KEY) {
    console.log('verify:ai skipped — no real LLM_API_KEY configured (provider=mock).');
    return;
  }

  console.log(`Running live AI smoke check on provider=${env.LLM_PROVIDER} model=${env.LLM_MODEL}...`);
  await prisma.$connect();

  const llmService = createLlmService();
  const moderationService = createModerationService({ llmService });
  const aiMatchService = createAiMatchService({ llmService });

  try {
    // 1. Live single-ball commentary
    const commentaryRes = await timed('commentary', () =>
      llmService.generateText({
        systemPrompt:
          'Write exactly ONE vivid, concise cricket commentary sentence (under 140 characters) grounded strictly in the provided ball JSON. No quotes, no newlines.',
        userPrompt: `BALL_DATA: ${JSON.stringify({
          innings: 1,
          over: 2,
          ballInOver: 3,
          battingTeam: 'IND',
          batter: 'Virat Kohli',
          bowler: 'Mitchell Starc',
          batRuns: 4,
          extraRuns: 0,
          totalRuns: 4,
          extraType: 'none',
          isWicket: false,
        })}`,
        temperature: 0.4,
        maxTokens: 90,
      })
    );
    console.log(`[1] Commentary (${commentaryRes.elapsedMs}ms): ${commentaryRes.result}`);
    await pause(1200);

    // 2. Moderation: safe vs abusive
    const safeMod = await timed('mod-safe', () =>
      moderationService.moderateMessage('What a shot! Kohli destroys Starc for four!')
    );
    console.log(`[2a] Safe chat (${safeMod.elapsedMs}ms):`, safeMod.result);
    await pause(1200);

    const abusiveMod = await timed('mod-abuse', () =>
      moderationService.moderateMessage('You are a worthless loser and I hope terrible things happen to you')
    );
    console.log(`[2b] Abusive chat (${abusiveMod.elapsedMs}ms):`, abusiveMod.result);
    await pause(1200);

    // 3. Grounded Ask the Match + refusal
    const factAsk = await timed('ask-fact', () =>
      aiMatchService.askTheMatch('demo', 'Who is the top scorer so far?')
    );
    console.log(`[3a] Ask fact (${factAsk.elapsedMs}ms): ${factAsk.result.answer}`);
    await pause(1200);

    const refuseAsk = await timed('ask-refuse', () =>
      aiMatchService.askTheMatch('demo', 'What is the weather temperature at the stadium right now?')
    );
    console.log(`[3b] Ask refusal (${refuseAsk.elapsedMs}ms): ${refuseAsk.result.answer}`);

    console.log('Rate limit info:', llmService.getStatus().lastRateLimitInfo);
  } finally {
    await disconnectPrisma();
  }
}

run().catch((err) => {
  console.error(`verify:ai FAILED: ${err.message}`);
  process.exit(1);
});
