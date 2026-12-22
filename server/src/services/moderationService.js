import { env } from '../config/env.js';
import { extractJsonText } from './llmService.js';

const PREFILTER_PATTERNS = [
  /\bkill\s+yourself\b/i,
  /\bkys\b/i,
  /\bgo\s+die\b/i,
  /\bi\s+will\s+kill\s+you\b/i,
  /\bfuck\s+you\b/i,
  /\bmotherfucker\b/i,
  /\bbitch\b/i,
  /\bcunt\b/i,
  /\bnigger\b/i,
  /\bfaggot\b/i,
  /\bretard\b/i,
];

/**
 * Deterministic fast abuse pre-filter (Layer A).
 * Runs in < 1ms with zero LLM cost.
 * @param {string} text
 * @returns {{ allowed: boolean, reason: string }}
 */
export function runDeterministicPrefilter(text) {
  for (const pattern of PREFILTER_PATTERNS) {
    if (pattern.test(text)) {
      return {
        allowed: false,
        reason: 'Message contains prohibited abusive language.',
      };
    }
  }
  return { allowed: true, reason: '' };
}

/**
 * Create a two-layer chat moderation service (Layer A regex + Layer B LLM JSON classifier).
 * @param {{ llmService: object }} options
 */
export function createModerationService({ llmService }) {
  async function moderateMessage(text) {
    const prefilter = runDeterministicPrefilter(text);
    if (!prefilter.allowed) {
      return { allowed: false, reason: prefilter.reason, layer: 'prefilter' };
    }

    const systemPrompt = [
      'You are a strict, fair sports fan-chat moderator for a live cricket match.',
      'ALLOW normal enthusiastic cricket banter (e.g., "What a terrible shot!", "Bowler got destroyed for 6!", "Come on India!", "Umpire blind today?").',
      'BLOCK hate speech, slurs, harassment, threats, personal abuse directed at people/groups, or explicit sexual/violent abuse.',
      'Respond with ONLY valid JSON: {"allowed": boolean, "reason": "brief reason"}.',
    ].join(' ');

    const userPrompt = `Classify this fan chat message:\n"${text}"`;

    try {
      const raw = await llmService.generateText({
        systemPrompt,
        userPrompt,
        temperature: 0,
        maxTokens: 100,
        responseFormat: 'json',
        purpose: 'moderation',
        model: env.LLM_MODERATION_MODEL,
      });
      const parsed = JSON.parse(extractJsonText(raw));
      if (typeof parsed?.allowed === 'boolean') {
        return {
          allowed: parsed.allowed,
          reason:
            typeof parsed.reason === 'string' && parsed.reason.trim()
              ? parsed.reason.trim()
              : parsed.allowed
                ? 'Allowed.'
                : 'Flagged by moderation.',
          layer: 'llm',
        };
      }
    } catch (err) {
      console.warn(`[moderation] LLM fallback to prefilter: ${err.message}`);
    }

    return {
      allowed: true,
      reason: 'Passed deterministic pre-filter.',
      layer: 'prefilter-fallback',
    };
  }

  return { moderateMessage };
}
