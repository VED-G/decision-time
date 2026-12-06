/**
 * Smoke test importing api/explain.js directly the way Vercel's Node runtime does.
 * Clears provider env keys before import so zero live API calls can ever occur.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMatchTimeline } from "../web/engine/match_state.js";
import { scoreReasons } from "../web/engine/reasons.js";
import { buildFacts } from "../web/engine/facts.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// Ensure no API keys exist in process.env before importing default Vercel handler
for (const key of ["GROQ_API_KEY", "GEMINI_API_KEY", "GROQ_MODEL", "GEMINI_MODEL"]) {
  delete process.env[key];
}

const { default: vercelHandler } = await import("../api/explain.js");
assert.equal(typeof vercelHandler, "function", "api/explain.js default export must be a handler function");

const match = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
const fallbackWeights = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/fallback_weights.json"), "utf8"));
const timeline = buildMatchTimeline(match);
const d5 = timeline.decisions.find((d) => d.id === "bowl-over-5");
const facts5 = buildFacts(d5, scoreReasons(d5, fallbackWeights), timeline.matchMeta);

function createMockRes() {
  const state = { statusCode: 200, body: null };
  return {
    status(code) {
      state.statusCode = code;
      return this;
    },
    json(obj) {
      state.body = obj;
      return this;
    },
    state,
  };
}

// (a) Valid request with no API keys set -> template fallback, no crash
const resValid = createMockRes();
await vercelHandler(
  {
    method: "POST",
    headers: { "x-forwarded-for": "127.0.0.1" },
    body: { facts: facts5, level: "regular", language: "en" },
  },
  resValid
);
assert.equal(resValid.state.statusCode, 200);
assert.equal(resValid.state.body?.source, "template");
assert.equal(resValid.state.body?.llmMode, "paraphrase");
assert.equal(resValid.state.body?.validated, true);
assert.ok(typeof resValid.state.body?.text === "string" && resValid.state.body.text.length > 0);

// (b) Oversized body (> 16 KB) -> 413 Payload too large
const resOversized = createMockRes();
await vercelHandler(
  {
    method: "POST",
    headers: { "x-forwarded-for": "127.0.0.1" },
    body: { facts: facts5, pad: "x".repeat(20 * 1024) },
  },
  resOversized
);
assert.equal(resOversized.state.statusCode, 413);
assert.equal(resOversized.state.body?.error, "Payload too large");

// (c1) Malformed string JSON body -> clean 400
const resMalformedString = createMockRes();
await vercelHandler(
  {
    method: "POST",
    headers: { "x-forwarded-for": "127.0.0.1" },
    body: "{not-valid-json",
  },
  resMalformedString
);
assert.equal(resMalformedString.state.statusCode, 400);
assert.equal(resMalformedString.state.body?.error, "Invalid JSON body");

// (c2) Vercel-style req.body getter throwing SyntaxError on malformed JSON -> clean 400
const resMalformedGetter = createMockRes();
const getterReq = {
  method: "POST",
  headers: { "x-forwarded-for": "127.0.0.1" },
  get body() {
    throw new SyntaxError("Invalid JSON");
  },
};
await vercelHandler(getterReq, resMalformedGetter);
assert.equal(resMalformedGetter.state.statusCode, 400);
assert.equal(resMalformedGetter.state.body?.error, "Invalid JSON body");

// (c3) Empty object missing facts -> clean 400
const resMissingFacts = createMockRes();
await vercelHandler(
  {
    method: "POST",
    headers: { "x-forwarded-for": "127.0.0.1" },
    body: {},
  },
  resMissingFacts
);
assert.equal(resMissingFacts.state.statusCode, 400);
assert.ok(typeof resMissingFacts.state.body?.error === "string");

console.log("FUNCTION SMOKE CHECK PASSED:");
console.log(
  JSON.stringify(
    {
      validNoKeys: { status: resValid.state.statusCode, source: resValid.state.body.source, llmMode: resValid.state.body.llmMode },
      oversizedBody: { status: resOversized.state.statusCode, error: resOversized.state.body.error },
      malformedString: { status: resMalformedString.state.statusCode, error: resMalformedString.state.body.error },
      malformedGetter: { status: resMalformedGetter.state.statusCode, error: resMalformedGetter.state.body.error },
      missingFacts: { status: resMissingFacts.state.statusCode, error: resMissingFacts.state.body.error },
    },
    null,
    2
  )
);
