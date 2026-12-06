/**
 * Strict output validator for LLM explanations.
 * Rejects any text with unallowed numbers, unallowed player/team names,
 * missing hedging words for inferences, or future-event leakage.
 */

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

// Common non-person capitalized words at sentence starts or cricket terms
const SAFE_CAPITALIZED_WORDS = new Set([
  "Over", "Powerplay", "Middle", "Death", "Captain", "Spin", "Pace",
  "Left", "Right", "However", "With", "After", "Because", "Since",
  "This", "That", "They", "Their", "Given", "Bringing", "Turning",
  "Switching", "Another", "Meanwhile", "Also", "Plus", "Still",
  "Likely", "Probably", "Maybe", "Shayad", "Kyunki", "Lekin",
  "Yahan", "Isliye", "Abhi", "Pichle", "Agle", "Model", "Data",
  "English", "Hinglish", "T20", "IPL", "LHB", "RHB", "RRR",
  "Batter", "Bowler", "Wicket", "Wickets", "Quota", "Matchup",
  "Phase", "Runs", "Balls", "Target", "Innings", "Chasing", "Need",
  "Needs", "Needed", "Only", "Just", "Here", "The", "At", "In",
  "On", "For", "From", "To", "As", "When", "While", "Although",
  "Though", "Yet", "So", "Or", "And", "But", "If", "No", "Not",
  "One", "Two", "Three", "Four", "Six", "A", "An",
]);

function isNumberAllowed(numStr, facts) {
  const clean = numStr.replace(/%$/, "");
  const val = Number(clean);
  if (!Number.isFinite(val)) return false;

  for (const allowed of facts.allowedNumbers || []) {
    if (Math.abs(val - allowed) < 1e-6) return true;
    // Allow integer rounding of allowed decimals (e.g., 10.2 -> 10)
    if (Math.abs(val - Math.round(allowed)) < 1e-6) return true;
    // Allow 1-decimal rounding of allowed decimals (e.g., 10.24 -> 10.2)
    if (Math.abs(val - Number(allowed.toFixed(1))) < 1e-6) return true;
  }
  return false;
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Validate LLM text against computed facts.
 * Returns { ok: boolean, reason: string | null, text: string }.
 */
export function validateExplanation(text, facts) {
  if (typeof text !== "string" || text.trim().length < 10) {
    return { ok: false, reason: "empty_or_too_short", text: "" };
  }
  const trimmed = text.trim();
  if (trimmed.length > 650) {
    return { ok: false, reason: "too_long", text: trimmed };
  }

  // 1. Hedging required for inferences (bowling_change)
  if ((facts.decisionType || "bowling_change") === "bowling_change") {
    const hasHedge = HEDGE_PATTERNS.some((re) => re.test(trimmed));
    if (!hasHedge) {
      return { ok: false, reason: "missing_hedge", text: trimmed };
    }
  }

  // 2. Future-event leakage checks (check before number allow-list for clearer diagnostics)
  for (const re of FUTURE_LEAKAGE_PATTERNS) {
    if (re.test(trimmed)) {
      return { ok: false, reason: "future_leakage_phrase", text: trimmed };
    }
  }

  const overMentions = [
    ...trimmed.matchAll(/\bovers?\s+(\d+)\b/gi),
    ...trimmed.matchAll(/\b(\d+)(?:st|nd|rd|th)\s+over\b/gi),
  ];
  for (const m of overMentions) {
    const mentionedOver = Number(m[1]);
    if (Number.isFinite(mentionedOver) && mentionedOver > Number(facts.over)) {
      return { ok: false, reason: `future_over:${mentionedOver}`, text: trimmed };
    }
  }

  // 3. Number allow-list check (handles percentages and rounded numbers)
  const numMatches = trimmed.match(/\b\d+(?:\.\d+)?%?/g) || [];
  for (const token of numMatches) {
    // Allow "T20" token specifically
    const idx = trimmed.indexOf(token);
    if (token === "20" && idx > 0 && trimmed[idx - 1].toUpperCase() === "T") {
      continue;
    }
    if (!isNumberAllowed(token, facts)) {
      return { ok: false, reason: `unallowed_number:${token}`, text: trimmed };
    }
  }

  // 4. Disallowed match roster names (players/teams from the match not in current decision facts)
  const allowedLower = new Set((facts.allowedNames || []).map((n) => n.toLowerCase()));
  for (const name of facts.rosterNames || []) {
    if (allowedLower.has(name.toLowerCase())) continue;
    const re = new RegExp(`\\b${escapeRegex(name)}\\b`, "i");
    if (re.test(trimmed)) {
      return { ok: false, reason: `unallowed_entity:${name}`, text: trimmed };
    }
  }

  // 5. Catch arbitrary multi-word Proper Names (e.g. "Virat Kohli", "Fake Player") not in allowedNames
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
      return { ok: false, reason: `unallowed_entity:${pair}`, text: trimmed };
    }
  }

  // 6. Reject mentions of future-only players
  for (const fp of facts.futurePlayers || []) {
    if (allowedLower.has(fp.toLowerCase())) continue;
    const re = new RegExp(`\\b${escapeRegex(fp)}\\b`, "i");
    if (re.test(trimmed)) {
      return { ok: false, reason: `future_player:${fp}`, text: trimmed };
    }
  }

  return { ok: true, reason: null, text: trimmed };
}
