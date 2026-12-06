/**
 * One-time reproducible pre-generator for web/data/pregenerated.json.
 * Runs each key-moment decision x level x language through the paraphrase path
 * and keeps ONLY entries that pass validateExplanation().
 * Reads keys solely from .env / process.env (never logged).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createExplainHandler } from "../api/explain.js";
import { buildMatchTimeline } from "../web/engine/match_state.js";
import { scoreReasons } from "../web/engine/reasons.js";
import { buildFacts } from "../web/engine/facts.js";
import { validateExplanation } from "../web/engine/validator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const envPath = path.join(ROOT, ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const idx = t.indexOf("=");
    if (idx <= 0) continue;
    const k = t.slice(0, idx).trim();
    const v = t.slice(idx + 1).trim();
    if (!(k in process.env)) process.env[k] = v;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const match = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
  const fitted = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/coefficients.json"), "utf8"));
  const fallback = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/fallback_weights.json"), "utf8"));

  const timeline = buildMatchTimeline(match);
  const handler = createExplainHandler({
    rateMax: 500,
    dailyRequestCap: 500,
    timeoutMs: 8000,
  });

  const entries = {};
  const counts = { groq: 0, gemini: 0, skippedTemplate: 0, rejected: 0 };

  for (const d of timeline.keyMoments) {
    for (const level of ["newbie", "regular", "nerd"]) {
      for (const language of ["en", "hinglish"]) {
        const res = scoreReasons(d, fitted, fallback, { level, language });
        const facts = buildFacts(d, res, timeline.matchMeta);
        const key = `${facts.decisionId}::${level}::${language}`;

        const out = { statusCode: 200, body: null };
        const mockRes = {
          status(c) {
            out.statusCode = c;
            return this;
          },
          json(obj) {
            out.body = obj;
            return this;
          },
        };
        const mockReq = {
          method: "POST",
          headers: { "x-forwarded-for": "127.0.0.1" },
          body: { facts, level, language, llmMode: "paraphrase" },
        };

        await handler(mockReq, mockRes);
        const body = out.body || {};

        if (body.source === "groq" || body.source === "gemini") {
          const v = validateExplanation(
            { text: body.text, reasons_used: body.reasonsUsed },
            facts,
            { level, requireReasonsUsed: true }
          );
          if (v.ok) {
            entries[key] = {
              text: v.text,
              reasonsUsed: v.reasonsUsed,
              provider: body.source,
              llmMode: "paraphrase",
              validated: true,
            };
            counts[body.source] += 1;
          } else {
            counts.rejected += 1;
          }
        } else {
          counts.skippedTemplate += 1;
        }

        await sleep(300);
      }
    }
  }

  const output = {
    generatedAt: new Date().toISOString(),
    llmMode: "paraphrase",
    totalGenerated: Object.keys(entries).length,
    counts,
    entries,
  };

  const outPath = path.join(ROOT, "web/data/pregenerated.json");
  fs.writeFileSync(outPath, JSON.stringify(output, null, 2) + "\n", "utf8");
  console.log(`Wrote ${outPath}: ${output.totalGenerated} entries`, counts);
}

main();
