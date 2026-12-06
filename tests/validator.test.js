import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMatchTimeline } from "../web/engine/match_state.js";
import { scoreReasons } from "../web/engine/reasons.js";
import { buildFacts } from "../web/engine/facts.js";
import { validateExplanation } from "../web/engine/validator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const match = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
const fallbackWeights = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/fallback_weights.json"), "utf8"));
const timeline = buildMatchTimeline(match);

const d16 = timeline.decisions.find((d) => d.id === "bowl-over-16");
const reasonRes16 = scoreReasons(d16, fallbackWeights);
const facts16 = buildFacts(d16, reasonRes16, timeline.matchMeta);

test("validator accepts valid hedged explanation with rounded numbers and %", () => {
  const pct = facts16.topReasonPct;
  const rrr1 = facts16.requiredRate.toFixed(1);
  const text = `${facts16.captain} likely brought on ${facts16.bowler} in over ${facts16.over} because of the ${facts16.phase} phase (${pct}%) with the required rate at ${rrr1}.`;
  const v = validateExplanation(text, facts16);
  assert.equal(v.ok, true, `Unexpected rejection: ${v.reason}`);
});

test("validator rejects injected fake numbers", () => {
  const text = `${facts16.captain} likely brought on ${facts16.bowler} because their economy is 99 and strike rate is 88%.`;
  const v = validateExplanation(text, facts16);
  assert.equal(v.ok, false);
  assert.match(v.reason, /^unallowed_number:/);
});

test("validator rejects injected fake external player/team names", () => {
  const text = `${facts16.captain} probably chose ${facts16.bowler} to counter Virat Kohli in over ${facts16.over}.`;
  const v = validateExplanation(text, facts16);
  assert.equal(v.ok, false);
  assert.match(v.reason, /^unallowed_entity:/);
});

test("validator rejects roster player not yet in match / not in current facts", () => {
  // Karthik Pillai only enters in over 17 (future player relative to over 16)
  const text = `${facts16.captain} likely picked ${facts16.bowler} to prepare for Karthik Pillai in over ${facts16.over}.`;
  const v = validateExplanation(text, facts16);
  assert.equal(v.ok, false);
});

test("validator rejects future over and future-event leakage", () => {
  const futureOverText = `${facts16.captain} probably picked ${facts16.bowler} in over ${facts16.over} before over 17 begins.`;
  const v1 = validateExplanation(futureOverText, facts16);
  assert.equal(v1.ok, false);
  assert.equal(v1.reason, "future_over:17");

  const futurePhraseText = `${facts16.captain} likely picked ${facts16.bowler} and he ended up conceding very few runs.`;
  const v2 = validateExplanation(futurePhraseText, facts16);
  assert.equal(v2.ok, false);
  assert.equal(v2.reason, "future_leakage_phrase");
});

test("validator rejects missing hedge words", () => {
  const unhedged = `${facts16.captain} definitely chose ${facts16.bowler} in over ${facts16.over} solely because of the ${facts16.phase} phase.`;
  const v = validateExplanation(unhedged, facts16);
  assert.equal(v.ok, false);
  assert.equal(v.reason, "missing_hedge");
});

test("validator accepts Hinglish hedging words", () => {
  const hinglish = `Over ${facts16.over} mein ${facts16.captain} ne ${facts16.bowler} ko shayad ${facts16.phase} phase ke liye bulaya hai.`;
  const v = validateExplanation(hinglish, facts16);
  assert.equal(v.ok, true, `Unexpected rejection: ${v.reason}`);
});
