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

test("vercel.json and package.json match static + ESM Node>=20 deployment requirements with security headers and no wildcard CORS", () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  assert.equal(vercel.buildCommand, null);
  assert.equal(vercel.outputDirectory, "web");
  const allHeaders = (vercel.headers || []).flatMap((h) => h.headers || []);
  const byKey = Object.fromEntries(allHeaders.map((h) => [h.key.toLowerCase(), h.value]));
  assert.equal(byKey["x-content-type-options"], "nosniff");
  assert.equal(byKey["referrer-policy"], "no-referrer");
  assert.equal(byKey["x-frame-options"], "DENY");
  assert.equal(byKey["access-control-allow-origin"], undefined);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.type, "module");
  assert.match(String(pkg.engines?.node || ""), />=2\d/);
});

test("no localhost, Windows paths, dev_server refs, or missing .js imports exist in /web or /api; /web/engine has zero browser globals", () => {
  const dirs = [path.join(ROOT, "web"), path.join(ROOT, "api")];
  for (const d of dirs) {
    for (const file of walkFiles(d)) {
      if (!file.endsWith(".js") && !file.endsWith(".html")) continue;
      const content = fs.readFileSync(file, "utf8");
      const rel = path.relative(ROOT, file);
      assert.equal(/dev_server|localhost|127\.0\.0\.1|[A-Za-z]:\\\\/.test(content), false, `Disallowed host/path ref in ${rel}`);

      if (file.endsWith(".js") && rel.startsWith(`web${path.sep}engine${path.sep}`)) {
        assert.equal(
          /\b(window|document|localStorage|sessionStorage)\b/.test(content),
          false,
          `Browser global found in engine module ${rel}`
        );
      }

      if (file.endsWith(".js")) {
        const importMatches = content.matchAll(/\bfrom\s+["']([^"']+)["']/g);
        for (const m of importMatches) {
          assert.ok(m[1].endsWith(".js"), `ESM import missing explicit .js extension in ${rel}: ${m[1]}`);
        }
      }
    }
  }
  const appJs = fs.readFileSync(path.join(ROOT, "web/app.js"), "utf8");
  assert.match(appJs, /fetch\(["']\/api\/explain["']/);
});
