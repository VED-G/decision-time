/**
 * Shared engine configuration, abuse limits, cricket constants, plain labels,
 * and causal-clause hooks. All thresholds live here and are documented in README.md.
 */

export const CRICKET_CONSTANTS = [4, 5, 6, 10, 20];

export const API_LIMITS = {
  rateLimitWindowMs: 60 * 1000,
  rateLimitMaxPerIp: 30,
  dailyRequestCap: 500,
  maxOutputTokens: 200,
  maxInputBytes: 16 * 1024,
  timeoutMs: 4500,
};

export const LEVEL_CAPS = {
  newbie: { maxWords: 32, maxSentences: 2 },
  regular: { maxWords: 48, maxSentences: 3 },
  nerd: { maxWords: 75, maxSentences: 4 },
};

export const REASON_THRESHOLDS = {
  alternativeMinShare: 0.2,
  dominantShareThreshold: 0.6,
  minPositiveContribution: 0.02,
  minTotalPositiveContribution: 0.05,
};

/**
 * Per-reason, per-level, per-language plain labels.
 * Newbie and Regular labels avoid technical jargon ("phase", "quota", "weight", "probability", "model", "matchup").
 */
export const REASON_LABELS = {
  phase: {
    newbie: { en: "stage of the innings", hinglish: "innings ka daur" },
    regular: { en: "stage of the innings", hinglish: "innings ka daur" },
    nerd: { en: "innings phase", hinglish: "innings phase" },
  },
  matchup: {
    newbie: { en: "left/right batter angle", hinglish: "left/right batter ka farq" },
    regular: { en: "left/right batter angle", hinglish: "left/right batter ka farq" },
    nerd: { en: "batter-hand matchup", hinglish: "batter-hand matchup" },
  },
  quota: {
    newbie: { en: "4-over bowler limit", hinglish: "4-over ki limit" },
    regular: { en: "4-over bowler limit", hinglish: "4-over ki limit" },
    nerd: { en: "bowler 4-over quota", hinglish: "bowler 4-over quota" },
  },
  recent_boundaries: {
    newbie: { en: "boundaries in the last over", hinglish: "pichle over ke boundaries" },
    regular: { en: "boundaries in the last over", hinglish: "pichle over ke boundaries" },
    nerd: { en: "recent boundaries & run bleed", hinglish: "recent boundaries & run bleed" },
  },
  set_batter: {
    newbie: { en: "settled batter at the crease", hinglish: "set batter aur wickets" },
    regular: { en: "settled batter & wickets down", hinglish: "set batter aur wickets" },
    nerd: { en: "set batter (balls faced) & wickets state", hinglish: "set batter (balls faced) & wickets" },
  },
  set_batter_fast: {
    newbie: { en: "batter scoring fast", hinglish: "tez khelta batter" },
    regular: { en: "batter scoring quickly & wickets", hinglish: "tez scoring aur wickets" },
    nerd: { en: "fast-scoring batter & wickets state", hinglish: "fast-scoring batter & wickets state" },
  },
  venue: {
    newbie: { en: "how this ground has played for spin", hinglish: "is ground par spin ka record kaisa raha hai" },
    regular: { en: "how this ground has played for spin", hinglish: "is ground par spin ka record kaisa raha hai" },
    nerd: { en: "venue spin tendency", hinglish: "venue spin tendency" },
  },
  form: {
    newbie: { en: "recent match form", hinglish: "pichle matches ki form" },
    regular: { en: "recent 5-match form", hinglish: "pichle 5 matches ki form" },
    nerd: { en: "rolling 5-match form", hinglish: "rolling 5-match form" },
  },
  pitch: {
    newbie: { en: "dry, slowing pitch", hinglish: "sukhi aur dheemi pitch" },
    regular: { en: "dry, slowing surface", hinglish: "sukhi, dheemi surface" },
    nerd: { en: "pitch condition assumption", hinglish: "pitch condition assumption" },
  },
};

export function getReasonLabel(reasonId, level = "regular", language = "en", context = {}) {
  const lvl = ["newbie", "regular", "nerd"].includes(level) ? level : "regular";
  const lang = language === "hinglish" ? "hinglish" : "en";
  if (reasonId === "set_batter" && context?.setBatterTrigger === "scoring_fast") {
    return REASON_LABELS.set_batter_fast[lvl][lang];
  }
  return REASON_LABELS[reasonId]?.[lvl]?.[lang] || reasonId;
}

/**
 * Per-reason keyword hooks (English and Hinglish) required when a causal clause
 * ("because", "so", "to", "isliye", "kyunki", "ke liye", "taaki") appears.
 */
export const REASON_HOOKS = {
  phase: [
    "powerplay",
    "first 6",
    "first six",
    "pehle 6",
    "middle overs",
    "beech ke",
    "death",
    "last 5",
    "last five",
    "aakhri 5",
    "stage",
    "phase",
    "innings ka daur",
    "early overs",
    "late overs",
  ],
  matchup: [
    "left-hand",
    "left hand",
    "right-hand",
    "right hand",
    "lhb",
    "rhb",
    "angle",
    "matchup",
    "batter ka farq",
    "hand",
  ],
  quota: [
    "4-over",
    "4 over",
    "four-over",
    "four over",
    "quota",
    "overs left",
    "over left",
    "overs bache",
    "over bache",
    "limit",
    "overs remaining",
    "overs bowled",
    "/4",
  ],
  recent_boundaries: [
    "boundary",
    "boundaries",
    "four",
    "six",
    "4s",
    "6s",
    "runs",
    "cost",
    "leaked",
    "pichle over",
    "previous over",
    "last over",
    "run bleed",
    "pade",
    "aaye",
  ],
  set_batter: [
    "set",
    "settled",
    "scoring fast",
    "scoring quickly",
    "quickly",
    "fast",
    "tez",
    "runs off",
    "balls",
    "breakthrough",
    "challenge",
    "wickets",
    "wicket",
    "down",
    "par set",
  ],
  venue: [
    "ground",
    "venue",
    "played for spin",
    "spin ka record",
    "spinners here",
    "average",
    "purane",
  ],
  form: [
    "form",
    "economy",
    "econ",
    "strike rate",
    "strike-rate",
    "recent",
    "last 5",
    "pichle 5",
    "haal",
  ],
  pitch: [
    "pitch",
    "surface",
    "turn",
    "grip",
    "bounce",
    "dry",
    "slow",
    "fresh",
    "sukhi",
    "dheemi",
    "ghumav",
    "uchhal",
    "taza",
  ],
  dew: ["dew", "wet", "grip", "oos", "geeli"],
  wind: ["wind", "breeze", "breezy", "hawa", "drift"],
};
