import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createExplainHandler } from "../api/explain.js";
import { buildMatchTimeline } from "../web/engine/match_state.js";
import { scoreReasons } from "../web/engine/reasons.js";
import { buildFacts } from "../web/engine/facts.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const match = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
const fallbackWeights = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/fallback_weights.json"), "utf8"));
const timeline = buildMatchTimeline(match);
const d5 = timeline.decisions.find((d) => d.id === "bowl-over-5");
const facts5 = buildFacts(d5, scoreReasons(d5, fallbackWeights), timeline.matchMeta);

function mockRes() {
  const out = { statusCode: 200, body: null };
  return {
    status(code) {
      out.statusCode = code;
      return this;
    },
    json(obj) {
      out.body = obj;
      return this;
    },
    out,
  };
}

function makeReq(body, ip = "127.0.0.1") {
  return {
    method: "POST",
    headers: { "x-forwarded-for": ip },
    body,
  };
}

test("no API keys -> falls back cleanly to template with paraphrase default mode", async () => {
  const handler = createExplainHandler({
    getEnv: () => ({}),
    fetchImpl: async () => {
      throw new Error("Should not call fetch without keys");
    },
  });
  const res = mockRes();
  await handler(makeReq({ facts: facts5, level: "regular", language: "en" }), res);
  assert.equal(res.out.statusCode, 200);
  assert.equal(res.out.body.source, "template");
  assert.equal(res.out.body.llmMode, "paraphrase");
  assert.equal(res.out.body.validated, true);
});

test("paraphrase mode sends baseline template; freeform flag sends raw facts mode", async () => {
  const seenPrompts = [];
  const handler = createExplainHandler({
    getEnv: () => ({ GROQ_API_KEY: "g-key", GROQ_MODEL: "g-model" }),
    fetchImpl: async (_url, opts) => {
      const body = JSON.parse(opts.body);
      seenPrompts.push(body.messages[0].content);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  text: `${facts5.captain} probably brought on ${facts5.bowler} after ${facts5.prevOverRuns} runs in over ${facts5.prevOver}.`,
                  reasons_used: [facts5.topReasonId],
                }),
              },
            },
          ],
        }),
      };
    },
  });

  const rPara = mockRes();
  await handler(makeReq({ facts: facts5, level: "regular", language: "en" }), rPara);
  assert.equal(rPara.out.body.llmMode, "paraphrase");
  assert.match(seenPrompts[0], /SAFE PARAPHRASE MODE/);

  const rFree = mockRes();
  await handler(makeReq({ facts: facts5, level: "regular", language: "en", llmMode: "freeform" }), rFree);
  assert.equal(rFree.out.body.llmMode, "freeform");
  assert.doesNotMatch(seenPrompts[1], /SAFE PARAPHRASE MODE/);
});

test("templatesOnly flag skips providers even when keys exist", async () => {
  let called = false;
  const handler = createExplainHandler({
    getEnv: () => ({
      GROQ_API_KEY: "test-key",
      GROQ_MODEL: "test-model",
    }),
    fetchImpl: async () => {
      called = true;
      throw new Error("Should not be called");
    },
  });
  const res = mockRes();
  await handler(makeReq({ facts: facts5, level: "newbie", language: "hinglish", templatesOnly: true }), res);
  assert.equal(called, false);
  assert.equal(res.out.statusCode, 200);
  assert.equal(res.out.body.source, "template");
});

test("Groq failure falls back to Gemini, and Groq+Gemini failures fall back to template", async () => {
  const handlerGroqFailGeminiOk = createExplainHandler({
    getEnv: () => ({
      GROQ_API_KEY: "g-key",
      GROQ_MODEL: "g-model",
      GEMINI_API_KEY: "gem-key",
      GEMINI_MODEL: "gem-model",
    }),
    fetchImpl: async (url) => {
      if (url.includes("groq.com")) {
        return { ok: false, status: 500 };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      text:
                        facts5.alternatives?.length > 0
                          ? `${facts5.captain} likely brought on ${facts5.bowler} in over ${facts5.over} after ${facts5.prevOverRuns} runs in over ${facts5.prevOver}. The 4-over bowler limit likely matters too.`
                          : `${facts5.captain} likely brought on ${facts5.bowler} in over ${facts5.over} after ${facts5.prevOverRuns} runs in over ${facts5.prevOver}.`,
                      reasons_used: [facts5.topReasonId],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      };
    },
  });
  const res1 = mockRes();
  await handlerGroqFailGeminiOk(makeReq({ facts: facts5, level: "regular", language: "en" }), res1);
  assert.equal(res1.out.statusCode, 200);
  assert.equal(res1.out.body.source, "gemini");

  const handlerBothFail = createExplainHandler({
    getEnv: () => ({
      GROQ_API_KEY: "g-key",
      GROQ_MODEL: "g-model",
      GEMINI_API_KEY: "gem-key",
      GEMINI_MODEL: "gem-model",
    }),
    fetchImpl: async () => {
      throw new Error("AbortError");
    },
  });
  const res2 = mockRes();
  await handlerBothFail(makeReq({ facts: facts5, level: "regular", language: "en" }), res2);
  assert.equal(res2.out.statusCode, 200);
  assert.equal(res2.out.body.source, "template");
});

test("Groq fake-number or unallowed reasons_used or Hinglish pressure-manage reply falls back to template", async () => {
  const handlerFakeNum = createExplainHandler({
    getEnv: () => ({ GROQ_API_KEY: "g-key", GROQ_MODEL: "g-model" }),
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                text: `${facts5.captain} likely chose ${facts5.bowler} with a 99% chance of a wicket.`,
                reasons_used: [facts5.topReasonId],
              }),
            },
          },
        ],
      }),
    }),
  });
  const res = mockRes();
  await handlerFakeNum(makeReq({ facts: facts5, level: "regular", language: "en" }), res);
  assert.equal(res.out.statusCode, 200);
  assert.equal(res.out.body.source, "template");
  assert.equal(res.out.body.validationRejected, true);

  const handlerHinglishInvent = createExplainHandler({
    getEnv: () => ({ GROQ_API_KEY: "g-key", GROQ_MODEL: "g-model" }),
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                text: `${facts5.captain} ne ${facts5.bowler} ko shayad pressure manage karne ke liye bulaya.`,
                reasons_used: [facts5.topReasonId],
              }),
            },
          },
        ],
      }),
    }),
  });
  const res2 = mockRes();
  await handlerHinglishInvent(makeReq({ facts: facts5, level: "regular", language: "hinglish" }), res2);
  assert.equal(res2.out.body.source, "template");
  assert.equal(res2.out.body.validationRejected, true);
});

test("cache avoids duplicate provider calls for same decisionId + level + language", async () => {
  let fetchCount = 0;
  const handler = createExplainHandler({
    getEnv: () => ({
      GROQ_API_KEY: "g-key",
      GROQ_MODEL: "g-model",
    }),
    fetchImpl: async () => {
      fetchCount += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  text:
                    facts5.alternatives?.length > 0
                      ? `${facts5.captain} probably brought on ${facts5.bowler} in over ${facts5.over}. The 4-over bowler quota likely matters (${facts5.topReasonPct}%).`
                      : `${facts5.captain} probably brought on ${facts5.bowler} in over ${facts5.over}.`,
                  reasons_used: [facts5.topReasonId],
                }),
              },
            },
          ],
        }),
      };
    },
  });
  const r1 = mockRes();
  await handler(makeReq({ facts: facts5, level: "nerd", language: "en" }), r1);
  const r2 = mockRes();
  await handler(makeReq({ facts: facts5, level: "nerd", language: "en" }), r2);
  assert.equal(fetchCount, 1);
  assert.equal(r2.out.body.cached, true);
  assert.equal(r2.out.body.source, "groq");
});

test("opening_spell never triggers LLM and oversized payload returns 413", async () => {
  let called = false;
  const handler = createExplainHandler({
    getEnv: () => ({ GROQ_API_KEY: "g-key", GROQ_MODEL: "g-model" }),
    fetchImpl: async () => {
      called = true;
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  const resOpen = mockRes();
  await handler(makeReq({ facts: { ...facts5, decisionType: "opening_spell" } }), resOpen);
  assert.equal(resOpen.out.statusCode, 400);
  assert.equal(called, false);

  const resHuge = mockRes();
  await handler(makeReq({ facts: facts5, pad: "x".repeat(20 * 1024) }), resHuge);
  assert.equal(resHuge.out.statusCode, 413);
});

test("dailyRequestCap falls back to template once cap is reached", async () => {
  let providerCalls = 0;
  const handler = createExplainHandler({
    dailyRequestCap: 2,
    getEnv: () => ({ GROQ_API_KEY: "g-key", GROQ_MODEL: "g-model" }),
    fetchImpl: async (_url, opts) => {
      providerCalls += 1;
      const body = JSON.parse(opts.body);
      const isMulti = (body.messages?.[1]?.content || "").includes("sentence count required: 2");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  text: isMulti
                    ? `${facts5.captain} probably brought ${facts5.bowler} after ${facts5.prevOverRuns} runs in over ${facts5.prevOver}. The 4-over bowler limit likely matters too.`
                    : `${facts5.captain} probably brought ${facts5.bowler} after ${facts5.prevOverRuns} runs in over ${facts5.prevOver}.`,
                  reasons_used: [facts5.topReasonId],
                }),
              },
            },
          ],
        }),
      };
    },
  });

  const r1 = mockRes();
  await handler(makeReq({ facts: facts5, level: "newbie", language: "en" }), r1);
  const r2 = mockRes();
  await handler(makeReq({ facts: facts5, level: "regular", language: "en" }), r2);
  const r3 = mockRes();
  await handler(makeReq({ facts: facts5, level: "nerd", language: "en" }), r3);

  assert.equal(providerCalls, 2);
  assert.equal(r1.out.body.source, "groq");
  assert.equal(r2.out.body.source, "groq");
  assert.equal(r3.out.body.source, "template");
  assert.equal(r3.out.body.dailyCapReached, true);
});

test("malformed JSON body and throwing req.body getter return clean 400", async () => {
  const handler = createExplainHandler({ getEnv: () => ({}) });
  const r1 = mockRes();
  await handler(makeReq("{not-json"), r1);
  assert.equal(r1.out.statusCode, 400);
  assert.equal(r1.out.body.error, "Invalid JSON body");

  const r2 = mockRes();
  await handler(
    {
      method: "POST",
      headers: { "x-forwarded-for": "127.0.0.1" },
      get body() {
        throw new SyntaxError("Unexpected token");
      },
    },
    r2
  );
  assert.equal(r2.out.statusCode, 400);
  assert.equal(r2.out.body.error, "Invalid JSON body");
});

test("LLM output with English gendered pronouns is rejected and falls back to gender-neutral template", async () => {
  let seenSystemPrompt = "";
  const genderedReplies = [
    `He likely brought on ${facts5.bowler} after ${facts5.prevOverRuns} runs in over ${facts5.prevOver}.`,
    `${facts5.captain} probably brought ${facts5.bowler} to challenge him in over ${facts5.over}.`,
    `His recent 5-match form likely points to ${facts5.bowler} in over ${facts5.over}.`,
    `She probably picks ${facts5.bowler} in over ${facts5.over}.`,
    `${facts5.captain} likely brings ${facts5.bowler} for her 5-match form in over ${facts5.over}.`,
  ];

  for (const badText of genderedReplies) {
    const handler = createExplainHandler({
      getEnv: () => ({ GROQ_API_KEY: "g-key", GROQ_MODEL: "g-model" }),
      fetchImpl: async (_url, opts) => {
        seenSystemPrompt = JSON.parse(opts.body).messages[0].content;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    text: badText,
                    reasons_used: [facts5.topReasonId],
                  }),
                },
              },
            ],
          }),
        };
      },
    });
    const res = mockRes();
    await handler(makeReq({ facts: facts5, level: "regular", language: "en" }), res);
    assert.equal(res.out.statusCode, 200);
    assert.equal(res.out.body.source, "template");
    assert.equal(res.out.body.validationRejected, true);
    assert.match(seenSystemPrompt, /Never use gendered pronouns\. Refer to people by name or role\./);
    assert.match(seenSystemPrompt, /Rewrite only\. Do not add new sentences, advice or opinions\./);
  }
});

test("paraphrase filler sentences and extra advice fall back cleanly to template", async () => {
  const fillers = [
    `${facts5.captain} ne ${facts5.bowler} ko shayad bulaya. Bas thoda dhyan se khelna hoga.`,
    `${facts5.captain} ne ${facts5.bowler} ko shayad bulaya. Lagta hai yeh unka main focus hai.`,
    `${facts5.captain} likely brought ${facts5.bowler} in over ${facts5.over}. They should play carefully.`,
  ];

  for (const bad of fillers) {
    const handler = createExplainHandler({
      getEnv: () => ({ GROQ_API_KEY: "g-key", GROQ_MODEL: "g-model" }),
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({ text: bad, reasons_used: [facts5.topReasonId] }),
              },
            },
          ],
        }),
      }),
    });
    const res = mockRes();
    await handler(makeReq({ facts: facts5, level: "regular", language: "hinglish" }), res);
    assert.equal(res.out.statusCode, 200);
    assert.equal(res.out.body.source, "template");
    assert.equal(res.out.body.validationRejected, true);
  }
});
