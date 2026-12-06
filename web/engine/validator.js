/**
 * Strict output validator for LLM explanations.
 * Enforces:
 *  - reasons_used subset of facts.allowedReasonIds (when provided or required)
 *  - causal-clause keyword hook check against allowedReasonIds (English & Hinglish)
 *  - banned invented-cause phrase list (including word-order variants)
 *  - English gendered pronoun ban
 *  - word and sentence caps per fan level
 *  - no technical jargon at newbie/regular
 *  - hedging required for inferences
 *  - strict number & entity allow-lists and future-leakage guards
 */

import { LEVEL_CAPS, REASON_HOOKS } from "./config.js";

export { LEVEL_CAPS };

const JARGON_REGEX = /\b(phases?|quotas?|weights?|probabilit(?:y|ies)|models?|matchups?)\b/i;

export const GENDERED_PRONOUN_REGEX = /\b(he|him|his|she|her|hers|himself|herself)\b/i;

const BANNED_CAUSE_PATTERNS = [
  /\bmanage\s+(?:the\s+|his\s+)?pressure\b/i,
  /\bpressure\s+(?:ko\s+|par\s+)?manage\b/i,
  /\bbuild(?:ing)?\s+pressure\b/i,
  /\bcreate\s+pressure\b/i,
  /\bput\s+pressure\b/i,
  /\bunder\s+pressure\b/i,
  /\bbreak\s+(?:the|this)\s+partnership\b/i,
  /\bpartnership\s+(?:ko\s+)?tod(?:ne|na)\b/i,
  /\bsajhedari\s+tod\b/i,
  /\bpressure\s+bana(?:ne|na)\b/i,
  /\bpressure\s+daal(?:ne|na)\b/i,
  /\bdabav\s+(?:bana|daal)\b/i,
  /\brattle\s+(?:the\s+)?batters?\b/i,
  /\btie\s+(?:him|her|them|the\s+batters?)\s+down\b/i,
  /\bsurprise\s+karne\b/i,
  /\bcaptain\s+ne\s+surprise\b/i,
  /\bgut\s+feel(?:ing)?\b/i,
  /\bcaptain(?:'s)?\s+(?:instinct|hunch|mind|gut)\b/i,
  /\bmental\s+edge\b/i,
  /\bpsychological\b/i,
  /\bwanted\s+to\s+confuse\b/i,
];

const CAUSAL_CLAUSE_REGEX =
  /\bbecause\b|\bsince\b|\bdue\s+to\b|(?:,\s*|\s+)so\b(?!\s+(?:far|much|many|few)\b)|\bin\s+order\s+to\b|\bto\s+(?:get|take|break|manage|rattle|tie|build|create|control|stop|check|force|challenge|surprise|keep|slow|dry|restrict|attack|defend|counter|exploit|save|give|try|bring|bowl|force)\b|\bisliye\b|\bkyunki\b|\bke\s+liye\b|\btaaki\b/i;

const HEDGE_PATTERNS = [
  /\blikely\b/i,
  /\bprobably\b/i,
  /\bsuggests?\b/i,
  /\bappears?\b/i,
  /\bmay\b/i,
  /\bmight\b/i,
  /\bcould\b/i,
  /\bpossibly\b/i,
  /\bplausibly\b/i,
  /\bseems?\b/i,
  /\bpoints to\b/i,
  /\bshayad\b/i,
  /\blagta hai\b/i,
  /\bho sakta\b/i,
  /\bmumkin\b/i,
  /\bsambhav\b/i,
];

const FUTURE_LEAKAGE_PATTERNS = [
  /\bwill (?:take|concede|get|win|lose|finish|bowl a)\b/i,
  /\bended up\b/i,
  /\bwent on to\b/i,
  /\bfinished (?:with|on)\b/i,
  /\bwon by\b/i,
  /\blost by\b/i,
  /\bnext over\b/i,
  /\blater in the innings\b/i,
  /\bafter this over\b/i,
  /\bthis over (?:went|goes|cost|yielded|took|produced)\b/i,
];

const SAFE_CAPITALIZED_WORDS = new Set([
  "Over", "Overs", "Powerplay", "Middle", "Death", "Captain", "Spin", "Pace",
  "Spinner", "Pacer", "Left", "Right", "However", "With", "After", "Because", "Since",
  "This", "That", "They", "Their", "Given", "Bringing", "Turning",
  "Switching", "Another", "Meanwhile", "Also", "Plus", "Still", "Heavy", "Breezy",
  "Likely", "Probably", "Maybe", "Shayad", "Kyunki", "Lekin", "Aur",
  "Yahan", "Isliye", "Abhi", "Pichle", "Agle", "Model", "Data", "Factor",
  "English", "Hinglish", "T20", "IPL", "LHB", "RHB", "RRR",
  "Batter", "Bowler", "Wicket", "Wickets", "Quota", "Matchup",
  "Phase", "Runs", "Balls", "Target", "Innings", "Chasing", "Need",
  "Needs", "Needed", "Only", "Just", "Here", "The", "At", "In",
  "On", "For", "From", "To", "As", "When", "While", "Although",
  "Though", "Yet", "So", "Or", "And", "But", "If", "No", "Not",
  "One", "Two", "Three", "Four", "Five", "Six", "A", "An", "Fast", "Slow",
  "First", "Last", "Stage", "Ground", "Dew", "Wind", "Form", "Recent",
  "Early", "Late", "Fresh", "Settled", "Boundaries", "Boundary", "Typical",
  "Each", "Rolling", "Average", "Innings", "Secondary",
]);

function isNumberAllowed(numStr, facts) {
  const clean = numStr.replace(/%$/, "");
  const val = Number(clean);
  if (!Number.isFinite(val)) return false;

  for (const allowed of facts.allowedNumbers || []) {
    if (Math.abs(val - allowed) < 1e-6) return true;
    if (Math.abs(val - Math.round(allowed)) < 1e-6) return true;
    if (Math.abs(val - Number(allowed.toFixed(1))) < 1e-6) return true;
  }
  return false;
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function countWords(text) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function countSentences(text) {
  const noDecimals = text.replace(/\d+\.\d+/g, (m) => m.replace(".", "_"));
  const parts = noDecimals
    .split(/[.!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^\([^)]+\)$/.test(s));
  return parts.length;
}

function splitSentences(text) {
  const noDecimals = text.replace(/\d+\.\d+/g, (m) => m.replace(".", "_"));
  return noDecimals
    .split(/[.!?]+/)
    .map((s) => s.replace(/(\d+)_(\d+)/g, "$1.$2").trim())
    .filter(Boolean);
}

function sentenceHasAllowedHook(sentence, allowedReasonIds) {
  const lower = sentence.toLowerCase();
  for (const rid of allowedReasonIds) {
    const hooks = REASON_HOOKS[rid] || [];
    for (const kw of hooks) {
      if (lower.includes(kw.toLowerCase())) {
        return true;
      }
    }
  }
  return false;
}

export function parseStructuredReply(input) {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    return {
      text: typeof input.text === "string" ? input.text : "",
      reasonsUsed: Array.isArray(input.reasons_used) ? input.reasons_used : null,
      hadStructuredPayload: true,
    };
  }
  if (typeof input === "string") {
    const cleaned = input
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    if (cleaned.startsWith("{") && cleaned.endsWith("}")) {
      try {
        const parsed = JSON.parse(cleaned);
        if (parsed && typeof parsed.text === "string") {
          return {
            text: parsed.text,
            reasonsUsed: Array.isArray(parsed.reasons_used) ? parsed.reasons_used : null,
            hadStructuredPayload: true,
          };
        }
      } catch {
        // Fall through
      }
    }
    return { text: input, reasonsUsed: null, hadStructuredPayload: false };
  }
  return { text: "", reasonsUsed: null, hadStructuredPayload: false };
}

/**
 * Validate LLM text (and optional reasons_used array) against computed facts and level rules.
 */
export function validateExplanation(input, facts, options = {}) {
  const { level = null, requireReasonsUsed = false } = options;
  const { text, reasonsUsed } = parseStructuredReply(input);

  if (typeof text !== "string" || text.trim().length < 10) {
    return { ok: false, reason: "empty_or_too_short", text: "", reasonsUsed };
  }
  const trimmed = text.trim();
  if (trimmed.length > 650) {
    return { ok: false, reason: "too_long", text: trimmed, reasonsUsed };
  }

  const allowedIds = facts.allowedReasonIds || [facts.topReasonId].filter(Boolean);

  // 0. Check reasons_used subset against facts.allowedReasonIds
  if (requireReasonsUsed && (!Array.isArray(reasonsUsed) || reasonsUsed.length === 0)) {
    return { ok: false, reason: "missing_reasons_used", text: trimmed, reasonsUsed };
  }
  if (Array.isArray(reasonsUsed)) {
    if (reasonsUsed.length === 0 && !facts.typicalChoiceOnly) {
      return { ok: false, reason: "empty_reasons_used", text: trimmed, reasonsUsed };
    }
    const allowedSet = new Set(allowedIds);
    for (const rid of reasonsUsed) {
      if (typeof rid !== "string" || !allowedSet.has(rid)) {
        return { ok: false, reason: `unallowed_reason_id:${rid}`, text: trimmed, reasonsUsed };
      }
    }
  }

  // 1. Word & sentence caps for the active level
  if (level && LEVEL_CAPS[level]) {
    const { maxWords, maxSentences } = LEVEL_CAPS[level];
    const wc = countWords(trimmed);
    const sc = countSentences(trimmed);
    if (wc > maxWords) {
      return { ok: false, reason: `word_cap_exceeded:${wc}>${maxWords}`, text: trimmed, reasonsUsed };
    }
    if (sc > maxSentences) {
      return { ok: false, reason: `sentence_cap_exceeded:${sc}>${maxSentences}`, text: trimmed, reasonsUsed };
    }
  }

  // 2. Jargon ban at Newbie and Regular levels
  if (level === "newbie" || level === "regular") {
    const jm = trimmed.match(JARGON_REGEX);
    if (jm) {
      return { ok: false, reason: `jargon_at_level:${jm[0].toLowerCase()}`, text: trimmed, reasonsUsed };
    }
  }

  // 3. Secondary banned invented-cause phrases (English & Hinglish, including word-order variants)
  for (const re of BANNED_CAUSE_PATTERNS) {
    const bm = trimmed.match(re);
    if (bm) {
      return { ok: false, reason: `banned_cause_phrase:${bm[0].toLowerCase()}`, text: trimmed, reasonsUsed };
    }
  }

  // 4. Hedging required for inferences
  if ((facts.decisionType || "bowling_change") === "bowling_change") {
    const hasHedge = HEDGE_PATTERNS.some((re) => re.test(trimmed));
    if (!hasHedge) {
      return { ok: false, reason: "missing_hedge", text: trimmed, reasonsUsed };
    }
  }

  // 5. Future-event leakage checks
  for (const re of FUTURE_LEAKAGE_PATTERNS) {
    if (re.test(trimmed)) {
      return { ok: false, reason: "future_leakage_phrase", text: trimmed, reasonsUsed };
    }
  }

  const overMentions = [
    ...trimmed.matchAll(/\bovers?\s+(\d+)\b/gi),
    ...trimmed.matchAll(/\b(\d+)(?:st|nd|rd|th)\s+over\b/gi),
  ];
  for (const m of overMentions) {
    const mentionedOver = Number(m[1]);
    if (Number.isFinite(mentionedOver) && mentionedOver > Number(facts.over)) {
      return { ok: false, reason: `future_over:${mentionedOver}`, text: trimmed, reasonsUsed };
    }
  }

  // 6. Number allow-list check (handles percentages and rounded numbers)
  const numMatches = trimmed.match(/\b\d+(?:\.\d+)?%?/g) || [];
  for (const token of numMatches) {
    const idx = trimmed.indexOf(token);
    if (token === "20" && idx > 0 && trimmed[idx - 1].toUpperCase() === "T") {
      continue;
    }
    if (!isNumberAllowed(token, facts)) {
      return { ok: false, reason: `unallowed_number:${token}`, text: trimmed, reasonsUsed };
    }
  }

  // 7. Disallowed match roster names
  const allowedLower = new Set((facts.allowedNames || []).map((n) => n.toLowerCase()));
  for (const name of facts.rosterNames || []) {
    if (allowedLower.has(name.toLowerCase())) continue;
    const re = new RegExp(`\\b${escapeRegex(name)}\\b`, "i");
    if (re.test(trimmed)) {
      return { ok: false, reason: `unallowed_entity:${name}`, text: trimmed, reasonsUsed };
    }
  }

  // 8. Arbitrary multi-word Proper Names not in allowedNames
  const allowedTokenSet = new Set();
  for (const name of facts.allowedNames || []) {
    for (const part of name.split(/\s+/)) {
      allowedTokenSet.add(part.toLowerCase());
    }
  }
  const twoWordCaps = trimmed.match(/\b[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b/g) || [];
  for (const pair of twoWordCaps) {
    if (allowedLower.has(pair.toLowerCase())) continue;
    const parts = pair.split(/\s+/);
    const allSafe = parts.every(
      (p) => SAFE_CAPITALIZED_WORDS.has(p) || allowedTokenSet.has(p.toLowerCase())
    );
    if (!allSafe) {
      return { ok: false, reason: `unallowed_entity:${pair}`, text: trimmed, reasonsUsed };
    }
  }

  // 9. Future-only players
  for (const fp of facts.futurePlayers || []) {
    if (allowedLower.has(fp.toLowerCase())) continue;
    const re = new RegExp(`\\b${escapeRegex(fp)}\\b`, "i");
    if (re.test(trimmed)) {
      return { ok: false, reason: `future_player:${fp}`, text: trimmed, reasonsUsed };
    }
  }

  // 10. Causal-clause hook check: every causal clause must cite a keyword hook from allowedReasonIds
  for (const sentence of splitSentences(trimmed)) {
    if (CAUSAL_CLAUSE_REGEX.test(sentence)) {
      if (!sentenceHasAllowedHook(sentence, allowedIds)) {
        return { ok: false, reason: "causal_clause_unhooked", text: trimmed, reasonsUsed };
      }
    }
  }

  // 11. Gender-neutral language check (reject English gendered pronouns)
  const gm = trimmed.match(GENDERED_PRONOUN_REGEX);
  if (gm) {
    return { ok: false, reason: `gendered_pronoun:${gm[0].toLowerCase()}`, text: trimmed, reasonsUsed };
  }

  return { ok: true, reason: null, text: trimmed, reasonsUsed };
}
