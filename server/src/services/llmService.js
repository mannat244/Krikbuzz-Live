import { env } from '../config/env.js';

const OPENAI_COMPAT_URLS = {
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openai: 'https://api.openai.com/v1/chat/completions',
};

const DEFAULT_COOLDOWN_MS = 30000;

/**
 * Custom error carrying HTTP status / rate-limit metadata from LLM providers.
 */
export class LlmError extends Error {
  constructor(message, { status = 500, isRateLimit = false, retryAfterMs = 0 } = {}) {
    super(message);
    this.name = 'LlmError';
    this.status = status;
    this.isRateLimit = isRateLimit;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Strip accidental markdown code fences from JSON responses.
 * @param {string} text
 * @returns {string}
 */
export function extractJsonText(text) {
  const trimmed = String(text || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return fenced ? fenced[1].trim() : trimmed;
}

/**
 * Deterministic local mock responder for tests and keyless local dev.
 */
async function mockGenerateText({ userPrompt, responseFormat }) {
  const prompt = String(userPrompt || '');
  const lower = prompt.toLowerCase();

  // 1. Moderation classifier mock
  if (lower.includes('classify this fan chat message')) {
    const blocked =
      /\b(idiot|stupid|moron|trash|die|hate|loser|shut up|kill|scam)\b/i.test(prompt) ||
      /you are (terrible|awful|pathetic|worthless)/i.test(prompt);
    return JSON.stringify({
      allowed: !blocked,
      reason: blocked ? 'Contains abusive or harassing language.' : 'Acceptable cricket banter.',
    });
  }

  // 2. Innings summary mock
  if (lower.includes('innings_fact_sheet') || lower.includes('three highlights')) {
    return JSON.stringify({
      summary: 'A competitive innings built on disciplined bowling and timely boundary hitting.',
      highlights: [
        'Solid powerplay start kept the run rate ticking.',
        'Key wickets in the middle overs pegged back the scoring.',
        'Controlled finish set up a compelling contest.',
      ],
    });
  }

  // 3. Ball commentary mock
  if (lower.includes('ball_data:')) {
    const match = prompt.match(/ball_data:\s*(\{[\s\S]*\})/);
    if (match) {
      try {
        const b = JSON.parse(match[1]);
        if (b.isWicket) {
          return `WICKET! ${b.bowler} strikes as ${b.dismissedPlayer || b.batter} departs (${b.wicketType || 'out'}) on ${b.over}.${b.ballInOver}.`;
        }
        if (b.extraType === 'wide') {
          return `Wide from ${b.bowler}, ${b.extraRuns} extra run added to ${b.battingTeam}.`;
        }
        if (b.extraType === 'no_ball') {
          return `No-ball by ${b.bowler}, ${b.totalRuns} total run${b.totalRuns === 1 ? '' : 's'} from the free-hit delivery.`;
        }
        if (b.batRuns === 6) {
          return `SIX! ${b.batter} launches ${b.bowler} over the ropes on ${b.over}.${b.ballInOver}!`;
        }
        if (b.batRuns === 4) {
          return `FOUR! ${b.batter} finds the boundary off ${b.bowler} on ${b.over}.${b.ballInOver}.`;
        }
        if (b.totalRuns === 0) {
          return `Dot ball from ${b.bowler} to ${b.batter}, tight line on ${b.over}.${b.ballInOver}.`;
        }
        return `${b.batter} takes ${b.totalRuns} run${b.totalRuns === 1 ? '' : 's'} off ${b.bowler} on ${b.over}.${b.ballInOver}.`;
      } catch {
        // Fallback below.
      }
    }
    return 'Steady cricket delivery recorded in the match centre.';
  }

  // 4. Ask the Match mock (strictly grounded in <match_fact_sheet>)
  const sheetMatch = prompt.match(/<match_fact_sheet>\s*([\s\S]*?)\s*<\/match_fact_sheet>/);
  const questionMatch = prompt.match(/<question>\s*([\s\S]*?)\s*<\/question>/);
  if (sheetMatch && questionMatch) {
    try {
      const sheet = JSON.parse(sheetMatch[1]);
      const q = questionMatch[1].toLowerCase();

      if (
        /\b(weather|temperature|rain|crowd|attendance|salary|contract|career|centuries|world cup|2011|who will win|predict|pitch report|head-to-head)\b/i.test(
          q
        )
      ) {
        return 'The stored match data does not contain that information (only ball-by-ball match events and derived stats are available).';
      }

      if (sheet.totalBallsRecorded === 0) {
        return 'No balls have been bowled in this match cycle yet, so there are no batting or bowling stats available.';
      }

      if (q.includes('top scorer') || q.includes('most runs') || q.includes('highest scorer')) {
        const scorers = sheet.leaders?.topScorers || [];
        if (scorers.length === 0) {
          return 'No batter statistics are recorded in the stored match data yet.';
        }
        const desc = scorers
          .map((s) => `${s.batter} (${s.runs} runs off ${s.ballsFaced} balls)`)
          .join(', ');
        return `The top scorer${scorers.length > 1 ? 's are' : ' is'} ${desc}.`;
      }

      if (q.includes('wicket taker') || q.includes('most wickets') || q.includes('top bowler')) {
        const bowlers = sheet.leaders?.topWicketTakers || [];
        if (bowlers.length === 0) {
          return 'No wickets have been taken in the stored match data yet.';
        }
        const desc = bowlers
          .map((b) => `${b.bowler} (${b.wickets} wicket${b.wickets === 1 ? '' : 's'} for ${b.runsConceded} runs in ${b.overs} overs)`)
          .join(', ');
        return `The top wicket-taker${bowlers.length > 1 ? 's are' : ' is'} ${desc}.`;
      }

      const activeInnings = sheet.innings?.[sheet.innings.length - 1];
      if (q.includes('run rate') && activeInnings) {
        return `The current run rate for ${activeInnings.battingTeam} is ${activeInnings.runRate} (${activeInnings.runs}/${activeInnings.wickets} in ${activeInnings.overs} overs).`;
      }

      if (q.includes('score') || q.includes('wickets') || q.includes('overs')) {
        if (activeInnings) {
          return `${activeInnings.battingTeam} is at ${activeInnings.runs}/${activeInnings.wickets} after ${activeInnings.overs} overs (run rate ${activeInnings.runRate}).`;
        }
      }

      if (q.includes('last ball') || q.includes('recent')) {
        const last = sheet.recentBalls?.[sheet.recentBalls.length - 1];
        if (last) {
          return `The last ball (seq ${last.seq}, ${last.over}.${last.ballInOver}) was bowled by ${last.bowler} to ${last.batter} for ${last.totalRuns} run${last.totalRuns === 1 ? '' : 's'}${last.isWicket ? ' (WICKET)' : ''}.`;
        }
      }

      if (activeInnings) {
        return `Based on the stored match data, ${activeInnings.battingTeam} is ${activeInnings.runs}/${activeInnings.wickets} in ${activeInnings.overs} overs. I can answer questions about scores, top scorers, wicket-takers, run rate, and recent balls.`;
      }
    } catch {
      // Fallback below.
    }
  }

  if (responseFormat === 'json') {
    return JSON.stringify({ ok: true });
  }
  return 'The stored match data does not contain enough information to answer that question.';
}

/**
 * Create a provider-agnostic LLM service with rate-limit cooldown tracking
 * and zero heavy SDK dependencies (uses Node 22 native fetch).
 */
export function createLlmService({
  provider = env.LLM_PROVIDER,
  apiKey = env.LLM_API_KEY,
  model = env.LLM_MODEL,
  baseUrl = env.LLM_BASE_URL,
  timeoutMs = env.LLM_TIMEOUT_MS,
  customGenerateText = null,
} = {}) {
  let activeProvider = customGenerateText ? 'custom' : provider;
  let activeGenerate = customGenerateText;
  let cooldownUntilMs = 0;
  let lastRateLimitInfo = null;

  function setOverride(fn) {
    activeGenerate = fn;
    activeProvider = fn ? 'custom' : provider;
  }

  function getStatus() {
    return {
      provider: activeProvider,
      model,
      inCooldown: Date.now() < cooldownUntilMs,
      cooldownRemainingMs: Math.max(0, cooldownUntilMs - Date.now()),
      lastRateLimitInfo,
    };
  }

  function recordRateLimitHeaders(headers) {
    const remainingReq = headers.get('x-ratelimit-remaining-requests');
    const remainingTok = headers.get('x-ratelimit-remaining-tokens');
    const retryAfter = headers.get('retry-after');
    if (remainingReq !== null || remainingTok !== null) {
      lastRateLimitInfo = {
        remainingRequests: remainingReq !== null ? Number(remainingReq) : null,
        remainingTokens: remainingTok !== null ? Number(remainingTok) : null,
      };
    }
    return retryAfter;
  }

  async function callOpenAiCompat({ systemPrompt, userPrompt, temperature, maxTokens, responseFormat, model: modelOverride }) {
    const endpoint = baseUrl || OPENAI_COMPAT_URLS[provider] || OPENAI_COMPAT_URLS.openai;
    const body = {
      model: modelOverride || model,
      temperature,
      max_tokens: maxTokens,
      messages: [
        ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
        { role: 'user', content: userPrompt },
      ],
      ...(responseFormat === 'json' ? { response_format: { type: 'json_object' } } : {}),
    };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const retryAfterHeader = recordRateLimitHeaders(res.headers);

    if (res.status === 429) {
      const retryAfterMs = retryAfterHeader
        ? Math.max(1000, Number(retryAfterHeader) * 1000 || DEFAULT_COOLDOWN_MS)
        : DEFAULT_COOLDOWN_MS;
      cooldownUntilMs = Date.now() + retryAfterMs;
      throw new LlmError(`LLM rate limited (HTTP 429) on ${provider}`, {
        status: 429,
        isRateLimit: true,
        retryAfterMs,
      });
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new LlmError(`LLM HTTP ${res.status} from ${provider}: ${text.slice(0, 160)}`, {
        status: res.status,
      });
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new LlmError(`LLM returned empty content from ${provider}`, { status: 502 });
    }
    return content.trim();
  }

  async function callGemini({ systemPrompt, userPrompt, temperature, maxTokens, responseFormat, model: modelOverride }) {
    const targetModel = modelOverride || model;
    const endpoint =
      baseUrl ||
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const body = {
      ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
        ...(responseFormat === 'json' ? { responseMimeType: 'application/json' } : {}),
      },
    };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 429) {
      cooldownUntilMs = Date.now() + DEFAULT_COOLDOWN_MS;
      throw new LlmError('LLM rate limited (HTTP 429) on gemini', {
        status: 429,
        isRateLimit: true,
        retryAfterMs: DEFAULT_COOLDOWN_MS,
      });
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new LlmError(`LLM HTTP ${res.status} from gemini: ${text.slice(0, 160)}`, {
        status: res.status,
      });
    }

    const data = await res.json();
    const content = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof content !== 'string' || !content.trim()) {
      throw new LlmError('LLM returned empty content from gemini', { status: 502 });
    }
    return content.trim();
  }

  /**
   * Generate text from the configured LLM provider.
   * Respects cooldown after HTTP 429 to avoid hammering rate-limited free tiers.
   */
  async function generateText({
    systemPrompt = '',
    userPrompt,
    temperature = 0.2,
    maxTokens = 256,
    responseFormat = 'text',
    purpose = 'general',
    model: modelOverride,
  }) {
    if (activeGenerate) {
      return activeGenerate({ systemPrompt, userPrompt, temperature, maxTokens, responseFormat, purpose, model: modelOverride });
    }

    if (activeProvider === 'mock' || !apiKey) {
      return mockGenerateText({ systemPrompt, userPrompt, temperature, maxTokens, responseFormat, purpose });
    }

    if (Date.now() < cooldownUntilMs) {
      throw new LlmError(`LLM provider ${activeProvider} is in rate-limit cooldown`, {
        status: 429,
        isRateLimit: true,
        retryAfterMs: cooldownUntilMs - Date.now(),
      });
    }

    if (activeProvider === 'gemini') {
      return callGemini({ systemPrompt, userPrompt, temperature, maxTokens, responseFormat, model: modelOverride });
    }

    return callOpenAiCompat({ systemPrompt, userPrompt, temperature, maxTokens, responseFormat, model: modelOverride });
  }

  return {
    generateText,
    getStatus,
    setOverride,
    getProvider: () => activeProvider,
    getModel: () => model,
  };
}
