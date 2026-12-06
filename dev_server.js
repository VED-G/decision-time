/**
 * Zero-dependency local HTTP dev server for /web static assets and /api/explain.
 * Supports optional HOST env var (default 127.0.0.1; set HOST=0.0.0.0 for LAN mobile testing).
 * Loads .env if present (never prints or exposes env values).
 */

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import explainHandler from "./api/explain.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.join(__dirname, "web");
const ENV_PATH = path.join(__dirname, ".env");

if (fs.existsSync(ENV_PATH)) {
  const lines = fs.readFileSync(ENV_PATH, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function wrapRes(nodeRes) {
  return {
    status(code) {
      nodeRes.statusCode = code;
      return this;
    },
    json(obj) {
      nodeRes.setHeader("Content-Type", "application/json; charset=utf-8");
      nodeRes.end(JSON.stringify(obj));
    },
  };
}

function getLanIps() {
  const ips = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    for (const info of entries || []) {
      if (info.family === "IPv4" && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  if (urlPath === "/api/explain") {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      req.body = Buffer.concat(chunks).toString("utf8");
      await explainHandler(req, wrapRes(res));
    });
    return;
  }

  let relPath = urlPath === "/" ? "/index.html" : urlPath;
  let targetFile = path.normalize(path.join(WEB_DIR, relPath));
  if (!targetFile.startsWith(WEB_DIR)) {
    res.statusCode = 403;
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
    res.statusCode = 404;
    res.end("Not found");
    return;
  }

  const ext = path.extname(targetFile);
  res.setHeader("Content-Type", MIME[ext] || "application/octet-stream");
  fs.createReadStream(targetFile).pipe(res);
});

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";

server.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
  if (HOST === "0.0.0.0") {
    console.log(`Local URL: http://127.0.0.1:${PORT}`);
    for (const ip of getLanIps()) {
      console.log(`LAN URL:   http://${ip}:${PORT}`);
    }
  }
});
