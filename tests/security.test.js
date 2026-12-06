import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const KEY_PATTERNS = [
  { name: "Groq key prefix (gsk_...)", re: /\bgsk_[A-Za-z0-9]{12,}\b/ },
  { name: "Google API key prefix (AIza...)", re: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
  {
    name: "Hard-coded GROQ_API_KEY assignment",
    re: /GROQ_API_KEY\s*[:=]\s*["']?(?!your_|process\.env|env\.)[A-Za-z0-9_-]{12,}/,
  },
  {
    name: "Hard-coded GEMINI_API_KEY assignment",
    re: /GEMINI_API_KEY\s*[:=]\s*["']?(?!your_|process\.env|env\.)[A-Za-z0-9_-]{12,}/,
  },
];

function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

test("no API keys or key-like strings exist in /web or /api source files", () => {
  const dirs = [path.join(ROOT, "web"), path.join(ROOT, "api")];
  for (const d of dirs) {
    for (const file of walkFiles(d)) {
      const content = fs.readFileSync(file, "utf8");
      for (const pat of KEY_PATTERNS) {
        assert.equal(
          pat.re.test(content),
          false,
          `Potential secret (${pat.name}) found in ${path.relative(ROOT, file)}`
        );
      }
    }
  }
});

test("no API keys or key-like strings exist in git commit history", () => {
  const gitBins = ["git", "C:\\Program Files\\Git\\cmd\\git.exe"];
  let diffHistory = null;
  for (const bin of gitBins) {
    try {
      diffHistory = execFileSync(bin, ["log", "-p", "--all"], {
        cwd: ROOT,
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
      });
      break;
    } catch {
      // Try next binary path
    }
  }
  assert.ok(typeof diffHistory === "string" && diffHistory.length > 0, "Could not inspect git log history");
  for (const pat of KEY_PATTERNS) {
    assert.equal(pat.re.test(diffHistory), false, `Potential secret (${pat.name}) found in git history`);
  }
});
