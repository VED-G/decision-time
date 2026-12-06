import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMatchTimeline } from "../web/engine/match_state.js";
import { evaluateOverDecision, formatEnglishOrdinal, renderOutcomeCardView } from "../web/engine/sim.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const match = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
const coeff = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/coefficients.json"), "utf8"));
const timeline = buildMatchTimeline(match);

test("Tier 3 Monte Carlo simulation is strictly deterministic for a given seed", () => {
  const over5 = timeline.overSummaries.find((o) => o.over === 5);
  const r1 = evaluateOverDecision(over5, coeff, 2026);
  const r2 = evaluateOverDecision(over5, coeff, 2026);
  assert.deepEqual(r1, r2);
  assert.equal(r1.runs, 2000);
  assert.equal(r1.actualBowlerType, "spin");
  assert.equal(r1.altBowlerType, "pace");
});

test("Tier 3 returns ordered ranges, valid percentile, and avoids pass/fail verdict", () => {
  const over10 = timeline.overSummaries.find((o) => o.over === 10);
  const r = evaluateOverDecision(over10, coeff, 4242);
  assert.ok(r.altRunsMin <= r.altRunsP10);
  assert.ok(r.altRunsP10 <= r.altRunsMedian);
  assert.ok(r.altRunsMedian <= r.altRunsP90);
  assert.ok(r.altRunsP90 <= r.altRunsMax);
  assert.ok(r.actualRunsPercentile >= 0 && r.actualRunsPercentile <= 100);
  assert.match(r.summaryText, /One over is a small sample/i);
  assert.doesNotMatch(r.summaryText, /\b(good decision|bad decision|passed|failed)\b/i);
});

test("formatEnglishOrdinal handles edge cases and fixes 32nd", () => {
  const expected = [
    [1, "1st"],
    [2, "2nd"],
    [3, "3rd"],
    [11, "11th"],
    [12, "12th"],
    [13, "13th"],
    [21, "21st"],
    [22, "22nd"],
    [23, "23rd"],
    [32, "32nd"],
    [51, "51st"],
    [83, "83rd"],
    [100, "100th"],
  ];
  for (const [n, label] of expected) {
    assert.equal(formatEnglishOrdinal(n), label);
  }

  const over5 = timeline.overSummaries.find((o) => o.over === 5);
  const sim = { ...evaluateOverDecision(over5, coeff, 2026), actualRunsPercentile: 32 };
  const enCard = renderOutcomeCardView(over5, sim, "regular", "en");
  assert.equal(enCard.tiles[2].value, "32nd percentile (of 2,000 simulated overs)");
});

test("Did it work? card renders cleanly in EN and Hinglish across all 3 levels with matching simulation numbers and no Hinglish ordinals", () => {
  const over5 = timeline.overSummaries.find((o) => o.over === 5);
  const sim = evaluateOverDecision(over5, coeff, 2026 + over5.over);

  const allowedNums = new Set([
    over5.over,
    over5.actualRuns,
    over5.actualWickets,
    sim.runs,
    sim.altRunsMin,
    sim.altRunsP10,
    sim.altRunsMedian,
    sim.altRunsP90,
    sim.altRunsMax,
    sim.altWicketRatePct,
    sim.actualRunsPercentile,
    10,
    90,
  ]);

  for (const level of ["newbie", "regular", "nerd"]) {
    const enCard = renderOutcomeCardView(over5, sim, level, "en");
    const hiCard = renderOutcomeCardView(over5, sim, level, "hinglish");

    assert.equal(enCard.badge, "Did it work?");
    assert.equal(hiCard.badge, "Kya yeh kaam aaya?");
    assert.match(enCard.smallSampleNote, /One over is a small sample/);
    assert.match(hiCard.smallSampleNote, /Ek over chhota sample hai/);

    const hiAllText = [
      hiCard.badge,
      hiCard.smallSampleNote,
      hiCard.headline,
      hiCard.body,
      ...hiCard.tiles.flatMap((t) => [t.label, t.value]),
    ].join(" ");
    assert.doesNotMatch(hiAllText, /\b\d+(?:st|nd|rd|th)\b/i, `Hinglish card used ordinal suffix: ${hiAllText}`);
    assert.doesNotMatch(
      hiAllText,
      /\b(Did it work\?|One over is a small sample|End of Over|conceded|simulated overs|Actual over|Compared against)\b/
    );

    for (const card of [enCard, hiCard]) {
      const cardText = [card.headline, card.body, ...card.tiles.flatMap((t) => [t.label, t.value])].join(" ");
      for (const m of cardText.replaceAll(",", "").matchAll(/\b\d+\b/g)) {
        const val = Number(m[0]);
        assert.ok(allowedNums.has(val), `Unexpected number ${val} in outcome card (${level}): ${cardText}`);
      }
    }
  }
});
