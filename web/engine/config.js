/**
 * Shared engine configuration, cricket constants, plain labels, and causal-clause hooks.
 * All remaining display thresholds live here and are documented in README.md.
 */

export const CRICKET_CONSTANTS = [4, 5, 6, 10, 20];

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
    nerd: { en: "set batter & wickets state", hinglish: "set batter & wickets state" },
  },
  venue: {
    newbie: { en: "how this ground usually plays", hinglish: "is ground ka record" },
    regular: { en: "ground spin tendency", hinglish: "ground ka spin record" },
    nerd: { en: "venue spin share & economy", hinglish: "venue spin tendency" },
  },
  form: {
    newbie: { en: "recent match form", hinglish: "pichle matches ki form" },
    regular: { en: "recent 5-match form", hinglish: "pichle 5 matches ki form" },
    nerd: { en: "rolling 5-match form", hinglish: "rolling 5-match form" },
  },
};

export function getReasonLabel(reasonId, level = "regular", language = "en") {
  const lvl = ["newbie", "regular", "nerd"].includes(level) ? level : "regular";
  const lang = language === "hinglish" ? "hinglish" : "en";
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
    "pitch",
    "surface",
    "record",
    "spinners here",
    "average",
    "purane",
    "usually plays",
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
  dew: ["dew", "wet", "grip", "oos", "geeli"],
  wind: ["wind", "breeze", "breezy", "hawa", "drift"],
};
