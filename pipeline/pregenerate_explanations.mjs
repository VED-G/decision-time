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
import { renderTemplate } from "../web/engine/templates.js";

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
  const regenInvalid = process.argv.includes("--regen-invalid");
  const fillMissing = process.argv.includes("--fill-missing");
  const match = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
  const fitted = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/coefficients.json"), "utf8"));
  const fallback = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/fallback_weights.json"), "utf8"));
  const outPath = path.join(ROOT, "web/data/pregenerated.json");

  const timeline = buildMatchTimeline(match);
  const handler = createExplainHandler({
    rateMax: 500,
    dailyRequestCap: 500,
    timeoutMs: 8000,
  });

  // Lookup map for all 66 (keyMoment x level x language) slots
  const factsByKey = new Map();
  for (const d of timeline.keyMoments) {
    for (const level of ["newbie", "regular", "nerd"]) {
      for (const language of ["en", "hinglish"]) {
        const res = scoreReasons(d, fitted, fallback, { level, language });
        const facts = buildFacts(d, res, timeline.matchMeta);
        factsByKey.set(`${facts.decisionId}::${level}::${language}`, { facts, level, language });
      }
    }
  }

  let entries = {};
  let removedKeys = [];
  if ((regenInvalid || fillMissing) && fs.existsSync(outPath)) {
    const existing = JSON.parse(fs.readFileSync(outPath, "utf8"));
    for (const [key, entry] of Object.entries(existing.entries || {})) {
      const slot = factsByKey.get(key);
      if (!slot) {
        removedKeys.push(key);
        continue;
      }
      const v = validateExplanation(
        { text: entry.text, reasons_used: entry.reasonsUsed },
        slot.facts,
        {
          level: slot.level,
          language: slot.language,
          llmMode: "paraphrase",
          baselineText: renderTemplate(slot.facts, slot.level, slot.language),
          requireReasonsUsed: true,
        }
      );
      if (v.ok) {
        entries[key] = entry;
      } else {
        removedKeys.push(key);
      }
    }
    console.log(`Removed ${removedKeys.length} invalid/gendered entries:`, removedKeys);
  }

  const missingKeys = Array.from(factsByKey.keys()).filter((k) => !entries[k]);
  const targetKeys = fillMissing ? missingKeys : regenInvalid ? removedKeys : Array.from(factsByKey.keys());
  const counts = { groq: 0, gemini: 0, skippedTemplate: 0, rejected: 0 };

  for (const key of targetKeys) {
    const slot = factsByKey.get(key);
    if (!slot) continue;
    const { facts, level, language } = slot;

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
        {
          level,
          language,
          llmMode: "paraphrase",
          baselineText: renderTemplate(facts, level, language),
          requireReasonsUsed: true,
        }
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

    await sleep(1100);
  }

  const totalCounts = { groq: 0, gemini: 0, totalSlots: factsByKey.size, removedInvalid: removedKeys.length, ...counts };
  for (const entry of Object.values(entries)) {
    if (entry.provider === "groq") totalCounts.groq += 1;
    else if (entry.provider === "gemini") totalCounts.gemini += 1;
  }

  const output = {
    generatedAt: new Date().toISOString(),
    llmMode: "paraphrase",
    totalGenerated: Object.keys(entries).length,
    totalSlots: factsByKey.size,
    counts: regenInvalid ? { removedInvalid: removedKeys.length, ...counts } : counts,
    entries,
  };

  fs.writeFileSync(outPath, JSON.stringify(output, null, 2) + "\n", "utf8");
  console.log(`Wrote ${outPath}: ${output.totalGenerated}/${factsByKey.size} entries`, output.counts);
}

main();
