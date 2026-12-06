import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMatchTimeline } from "../web/engine/match_state.js";
import { scoreReasons } from "../web/engine/reasons.js";
import { buildFacts } from "../web/engine/facts.js";
import { validateExplanation, GENDERED_PRONOUN_REGEX } from "../web/engine/validator.js";
import { renderTemplate, renderFieldShuffleText } from "../web/engine/templates.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const match = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
const fallbackWeights = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/fallback_weights.json"), "utf8"));
const timeline = buildMatchTimeline(match);

const d16 = timeline.decisions.find((d) => d.id === "bowl-over-16");
const reasonRes16 = scoreReasons(d16, fallbackWeights);
const facts16 = buildFacts(d16, reasonRes16, timeline.matchMeta);

test("validator accepts valid hedged explanation with rounded numbers, %, and cricket constants (first 6 overs)", () => {
  const pct = facts16.topReasonPct;
  const rrr1 = facts16.requiredRate.toFixed(1);
  const text = `${facts16.captain} likely brought on ${facts16.bowler} in over ${facts16.over} because of the death overs (${pct}%) with RRR ${rrr1}, after the first 6 overs.`;
  const v = validateExplanation(text, facts16, { level: "nerd" });
  assert.equal(v.ok, true, `Unexpected rejection: ${v.reason}`);
});

test("validator rejects wrong score / injected fake numbers", () => {
  const text = `${facts16.captain} likely brought on ${facts16.bowler} with the score at 199/9 and economy 99.`;
  const v = validateExplanation(text, facts16);
  assert.equal(v.ok, false);
  assert.match(v.reason, /^unallowed_number:/);
});

test("validator rejects injected fake external player/team names", () => {
  const text = `${facts16.captain} probably chose ${facts16.bowler} over Virat Kohli in over ${facts16.over}.`;
  const v = validateExplanation(text, facts16);
  assert.equal(v.ok, false);
  assert.match(v.reason, /^unallowed_entity:/);
});

test("validator rejects roster player not yet in match / not in current facts", () => {
  const text = `${facts16.captain} likely picked ${facts16.bowler} ahead of Karthik Pillai in over ${facts16.over}.`;
  const v = validateExplanation(text, facts16);
  assert.equal(v.ok, false);
});

test("validator rejects future over and future-event leakage", () => {
  const futureOverText = `${facts16.captain} probably picked ${facts16.bowler} in over ${facts16.over} before over 17 begins.`;
  const v1 = validateExplanation(futureOverText, facts16);
  assert.equal(v1.ok, false);
  assert.equal(v1.reason, "future_over:17");

  const futurePhraseText = `${facts16.captain} likely picked ${facts16.bowler} and they ended up conceding very few runs.`;
  const v2 = validateExplanation(futurePhraseText, facts16);
  assert.equal(v2.ok, false);
  assert.equal(v2.reason, "future_leakage_phrase");
});

test("validator rejects missing hedge words", () => {
  const unhedged = `${facts16.captain} chose ${facts16.bowler} in over ${facts16.over} in the death overs.`;
  const v = validateExplanation(unhedged, facts16);
  assert.equal(v.ok, false);
  assert.equal(v.reason, "missing_hedge");
});

test("validator accepts Hinglish hedging words", () => {
  const hinglish = `Over ${facts16.over} mein ${facts16.captain} ne ${facts16.bowler} ko shayad bulaya hai.`;
  const v = validateExplanation(hinglish, facts16, { level: "newbie" });
  assert.equal(v.ok, true, `Unexpected rejection: ${v.reason}`);
});

test("validator rejects reasons_used outside allowedReasonIds or missing reasons_used", () => {
  const validText = `${facts16.captain} likely picked ${facts16.bowler} in over ${facts16.over}.`;
  const vMissing = validateExplanation(validText, facts16, { level: "regular", requireReasonsUsed: true });
  assert.equal(vMissing.ok, false);
  assert.equal(vMissing.reason, "missing_reasons_used");

  const vBadId = validateExplanation(
    JSON.stringify({ text: validText, reasons_used: ["invented_reason"] }),
    facts16,
    { level: "regular", requireReasonsUsed: true }
  );
  assert.equal(vBadId.ok, false);
  assert.equal(vBadId.reason, "unallowed_reason_id:invented_reason");
});

test("validator rejects text over level word cap", () => {
  const longText = `${facts16.captain} likely brought ${facts16.bowler} back for over ${facts16.over} ` +
    "because the bowling team needs tight lines and disciplined lengths across every ball in this chase right now to keep runs down and defend the target well.";
  const v = validateExplanation(longText, facts16, { level: "newbie" });
  assert.equal(v.ok, false);
  assert.match(v.reason, /^word_cap_exceeded:/);
});

test("validator rejects jargon at Newbie and Regular levels", () => {
  const jargonText = `${facts16.captain} likely brought ${facts16.bowler} in over ${facts16.over} due to this phase and quota.`;
  const vNewbie = validateExplanation(jargonText, facts16, { level: "newbie" });
  const vReg = validateExplanation(jargonText, facts16, { level: "regular" });
  assert.equal(vNewbie.ok, false);
  assert.match(vNewbie.reason, /^jargon_at_level:/);
  assert.equal(vReg.ok, false);
  assert.match(vReg.reason, /^jargon_at_level:/);

  const vNerd = validateExplanation(jargonText, facts16, { level: "nerd" });
  assert.equal(vNerd.ok, true);
});

test("validator rejects causal clauses lacking an allowed reason hook", () => {
  const unhooked = `${facts16.captain} likely picked ${facts16.bowler} in over ${facts16.over} because the bowler looked sharp.`;
  const v = validateExplanation(unhooked, facts16, { level: "regular" });
  assert.equal(v.ok, false);
  assert.equal(v.reason, "causal_clause_unhooked");
});

test("adversarial invented-cause strings rejected across ALL levels (newbie, regular, nerd)", () => {
  const attacks = [
    `${facts16.captain} ne ${facts16.bowler} ko shayad pressure ko manage karne ke liye bulaya.`,
    `${facts16.captain} likely brought ${facts16.bowler} to rattle the batters in over ${facts16.over}.`,
    `${facts16.captain} probably picked ${facts16.bowler} to tie him down in over ${facts16.over}.`,
    `Over ${facts16.over} mein ${facts16.captain} ne ${facts16.bowler} ko shayad captain ne surprise karne ke liye laaya.`,
  ];

  for (const level of ["newbie", "regular", "nerd"]) {
    for (const attack of attacks) {
      const v = validateExplanation(attack, facts16, { level });
      assert.equal(v.ok, false, `Attack was NOT rejected at level=${level}: ${attack}`);
    }
  }
});

test("pitch causal hook passes when pitch is allowed and rejects when pitch is absent", () => {
  const pitchText = `${facts16.captain} likely brought ${facts16.bowler} because a dry, slowing pitch offers grip and turn.`;
  const vOk = validateExplanation(pitchText, facts16, { level: "regular" });
  assert.equal(vOk.ok, true, `Unexpected rejection: ${vOk.reason}`);

  const factsNoPitch = {
    ...facts16,
    allowedReasonIds: ["phase"],
  };
  const vFail = validateExplanation(pitchText, factsNoPitch, { level: "regular" });
  assert.equal(vFail.ok, false);
  assert.equal(vFail.reason, "causal_clause_unhooked");
});

test("scoring-fast set_batter hooks pass causal validation when set_batter is allowed", () => {
  const fastEn = `${facts16.captain} likely brought ${facts16.bowler} because ${facts16.striker} is scoring fast.`;
  const fastHi = `Over ${facts16.over} mein ${facts16.bowler} shayad isliye aaye kyunki ${facts16.striker} tez khel rahe hain.`;
  const factsWithSetBatter = {
    ...facts16,
    allowedReasonIds: ["set_batter"],
  };
  assert.equal(validateExplanation(fastEn, factsWithSetBatter, { level: "newbie" }).ok, true);
  assert.equal(validateExplanation(fastHi, factsWithSetBatter, { level: "newbie" }).ok, true);
});

test("validator rejects English gendered pronouns (he, him, his, she, her)", () => {
  const pronounCases = [
    `${facts16.captain} likely brought ${facts16.bowler} because he wanted pace in the death overs.`,
    `${facts16.captain} likely brought ${facts16.bowler} to challenge him in the death overs.`,
    `His pace likely helps ${facts16.captain} in the death overs with ${facts16.bowler}.`,
    `${facts16.captain} likely brought ${facts16.bowler} because she wanted pace in the death overs.`,
    `Her recent form likely points to ${facts16.bowler} in the death overs.`,
  ];

  for (const text of pronounCases) {
    const v = validateExplanation(text, facts16, { level: "nerd" });
    assert.equal(v.ok, false, `Gendered pronoun was NOT rejected: ${text}`);
    assert.match(v.reason, /^gendered_pronoun:/);
  }
});

test("EVERY rendered template across all reasons, levels, languages, and shuffles contains zero gendered English pronouns", () => {
  const reasonIds = ["phase", "matchup", "quota", "recent_boundaries", "set_batter", "venue", "form", "pitch"];
  for (const rid of reasonIds) {
    const triggers = rid === "set_batter" ? ["settled", "scoring_fast"] : ["settled"];
    for (const trig of triggers) {
      const f = {
        ...facts16,
        typicalChoiceOnly: false,
        setBatterTrigger: trig,
        strikerBalls: trig === "scoring_fast" ? 11 : 32,
        strikerRuns: trig === "scoring_fast" ? 23 : 58,
        topReasonId: rid,
        topReasonPct: 55,
        alternatives: rid === "phase" ? [] : [{ id: "phase", label: "stage", pct: 25 }],
        allowedReasonIds: Array.from(new Set([rid, "phase", "dew", "pitch"])),
        allowedNumbers: Array.from(new Set([...facts16.allowedNumbers, 55, 25, 5, 7.1, 139.2, 11, 23])),
      };
      for (const level of ["newbie", "regular", "nerd"]) {
        for (const lang of ["en", "hinglish"]) {
          const text = renderTemplate(f, level, lang);
          assert.doesNotMatch(
            text,
            GENDERED_PRONOUN_REGEX,
            `Gendered pronoun found in template ${rid} (${trig}) ${level}/${lang}: ${text}`
          );
        }
      }
    }
  }

  const typFacts = { ...facts16, typicalChoiceOnly: true, topReasonId: null, alternatives: [] };
  for (const level of ["newbie", "regular", "nerd"]) {
    for (const lang of ["en", "hinglish"]) {
      const text = renderTemplate(typFacts, level, lang);
      assert.doesNotMatch(
        text,
        GENDERED_PRONOUN_REGEX,
        `Gendered pronoun found in typicalChoiceOnly ${level}/${lang}: ${text}`
      );
    }
  }

  for (const shuffle of timeline.decisions.filter((d) => d.decisionType === "field_shuffle")) {
    for (const lang of ["en", "hinglish"]) {
      const text = renderFieldShuffleText(shuffle, lang);
      assert.doesNotMatch(text, GENDERED_PRONOUN_REGEX, `Gendered pronoun in shuffle ${shuffle.id}/${lang}: ${text}`);
    }
  }
});

test("validator rejects advice and filler opinion sentences across all levels", () => {
  const fillers = [
    `${facts16.captain} ne ${facts16.bowler} ko shayad bulaya hai. Bas thoda dhyan se khelna hoga.`,
    `Over ${facts16.over} mein ${facts16.bowler} shayad aaye hain. Lagta hai yeh unka main focus hai.`,
    `${facts16.captain} likely brought ${facts16.bowler} in over ${facts16.over}. They should play carefully.`,
    `${facts16.captain} likely brought ${facts16.bowler} in over ${facts16.over}. The batter needs to be watched.`,
  ];

  for (const level of ["newbie", "regular", "nerd"]) {
    for (const sample of fillers) {
      const v = validateExplanation(sample, facts16, { level });
      assert.equal(v.ok, false, `Filler/advice was NOT rejected at ${level}: ${sample}`);
      assert.match(v.reason, /^filler_or_advice:/);
    }
  }
});

test("paraphrase mode requires matching sentence count and baseline content tokens per sentence", () => {
  const baseline = renderTemplate(facts16, "regular", "en");
  const okParaphrase =
    facts16.alternatives?.length > 0
      ? `${facts16.captain} likely goes with ${facts16.bowler} (${facts16.bowlerStyleLabel}) in the last 5 overs at over ${facts16.over}. The ${facts16.alternatives[0].label} probably plays a role too.`
      : `${facts16.captain} likely goes with ${facts16.bowler} (${facts16.bowlerStyleLabel}) in the last 5 overs at over ${facts16.over}.`;
  assert.equal(
    validateExplanation(okParaphrase, facts16, {
      level: "regular",
      language: "en",
      llmMode: "paraphrase",
      baselineText: baseline,
    }).ok,
    true
  );

  // Extra sentence rejected
  const extraSentence = `${baseline} Extra filler sentence about ${facts16.bowler}.`;
  const vCount = validateExplanation(extraSentence, facts16, {
    level: "regular",
    language: "en",
    llmMode: "paraphrase",
    baselineText: baseline,
  });
  assert.equal(vCount.ok, false);
  assert.match(vCount.reason, /^paraphrase_sentence_count:/);

  // Same sentence count (1 sentence) but zero content tokens from baseline or facts
  const zeroTokenFiller = `Things probably stayed totally quiet today.`;
  const vTok = validateExplanation(zeroTokenFiller, facts16, {
    level: "regular",
    language: "en",
    llmMode: "paraphrase",
    baselineText: baseline,
  });
  assert.equal(vTok.ok, false);
  assert.equal(vTok.reason, "paraphrase_filler_sentence");
});

test("Hinglish Nerd templates follow Regular+stats structure with no English hedges or banned analytical words", () => {
  const d5 = timeline.keyMoments[0];
  const f5 = buildFacts(d5, scoreReasons(d5, fallbackWeights, fallbackWeights, { level: "nerd", language: "hinglish" }), timeline.matchMeta);
  const regularHi = renderTemplate(f5, "regular", "hinglish");
  const nerdHi = renderTemplate(f5, "nerd", "hinglish");
  assert.doesNotMatch(regularHi, /\b(likely|probably|drive|inference|probability|factor share)\b/i);
  assert.doesNotMatch(nerdHi, /\b(likely|probably|drive|inference|probability|factor share)\b/i);
  assert.match(nerdHi, /Sabse bada factor:/);
  assert.equal(validateExplanation(nerdHi, f5, { level: "nerd", language: "hinglish" }).ok, true);

  const mixedHedge = `${facts16.captain} probably ne ${facts16.bowler} ko shayad over ${facts16.over} mein bulaya.`;
  const vMix = validateExplanation(mixedHedge, facts16, { level: "regular", language: "hinglish" });
  assert.equal(vMix.ok, false);
  assert.match(vMix.reason, /^hinglish_english_mix:/);
});
