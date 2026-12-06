import { validateExplanation } from "../web/engine/validator.js";
import { renderTemplate } from "../web/engine/templates.js";

const MAX_BODY_BYTES = 16 * 1024;
const DEFAULT_TIMEOUT_MS = 4500;
const DEFAULT_RATE_WINDOW_MS = 60 * 1000;
const DEFAULT_RATE_MAX = 30;
const MAX_OUTPUT_TOKENS = 180;

function buildPrompts(facts, level, language) {
  const levelGuide = {
    newbie: "Explain in simple everyday cricket terms for a casual fan. Avoid jargon.",
    regular: "Explain clearly for a regular T20 viewer. Keep tactical detail light.",
    nerd: "Give concise analytical phrasing referencing the computed percentages and rates.",
  }[level] || "Explain clearly for a regular T20 viewer.";

  const langGuide =
    language === "hinglish"
      ? "Write in natural conversational Hinglish (Roman script mixing Hindi and English cricket words). Include a hedging word like 'shayad', 'lagta hai', or 'likely'."
      : "Write in clear English. Include a hedging word like 'likely' or 'probably'.";

  const systemPrompt = [
    "You phrase cricket tactical inferences into 2-3 short sentences.",
    "STRICT RULES:",
    "1. NEVER invent, compute, or add any number, percentage, player name, or team name not explicitly present in the provided JSON facts.",
    "2. ALWAYS hedge inferences with words like 'likely', 'probably', 'shayad', or 'lagta hai'. Never claim to know the captain's mind or intentions.",
    "3. NEVER mention events after this decision or speculate about what will happen in the over.",
    levelGuide,
    langGuide,
  ].join(" ");

  // Send only minimal structured facts (exclude large roster arrays)
  const compactFacts = {
    over: facts.over,
    prevOver: facts.prevOver,
    phase: facts.phase,
    battingTeam: facts.battingTeam,
    bowlingTeam: facts.bowlingTeam,
    captain: facts.captain,
    bowler: facts.bowler,
    bowlerType: facts.bowlerType,
    bowlerStyleLabel: facts.bowlerStyleLabel,
    bowlerOversAlreadyBowled: facts.bowlerOversAlreadyBowled,
    bowlerQuotaRemaining: facts.bowlerQuotaRemaining,
    striker: facts.striker,
    strikerHand: facts.strikerHand,
    strikerRuns: facts.strikerRuns,
    strikerBalls: facts.strikerBalls,
    scoreRuns: facts.scoreRuns,
    wicketsDown: facts.wicketsDown,
    runsRequired: facts.runsRequired,
    ballsRemaining: facts.ballsRemaining,
    requiredRate: facts.requiredRate,
    prevOverRuns: facts.prevOverRuns,
    prevOverBoundaries: facts.prevOverBoundaries,
    topReasonLabel: facts.topReasonLabel,
    topReasonPct: facts.topReasonPct,
    choiceProbPct: facts.choiceProbPct,
    alternatives: facts.alternatives,
    weightsSource: facts.weightsSource,
  };

  const userPrompt = `Facts JSON:\n${JSON.stringify(compactFacts)}\n\nWrite 2-3 sentences explaining the likely reason for this bowling decision.`;
  return { systemPrompt, userPrompt };
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callGroq({ fetchImpl, apiKey, model, systemPrompt, userPrompt, timeoutMs }) {
  const res = await fetchWithTimeout(
    fetchImpl,
    "https://api.groq.com/openai/v1/chat/completions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        max_tokens: MAX_OUTPUT_TOKENS,
        temperature: 0.3,
      }),
    },
    timeoutMs
  );
  if (!res.ok) {
    throw new Error(`Groq HTTP ${res.status}`);
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text || typeof text !== "string") {
    throw new Error("Groq empty response");
  }
  return text.trim();
}

async function callGemini({ fetchImpl, apiKey, model, systemPrompt, userPrompt, timeoutMs }) {
  const generationConfig = {
    temperature: 0.3,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
  };
  if (/2\.5|3\./.test(model)) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const res = await fetchWithTimeout(
    fetchImpl,
    url,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig,
      }),
    },
    timeoutMs
  );
  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}`);
  }
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || "").join(" ").trim();
  if (!text) {
    throw new Error("Gemini empty response");
  }
  return text;
}

/**
 * Factory for testable /api/explain handler.
 */
export function createExplainHandler(deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const getEnv = deps.getEnv || (() => process.env);
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const rateWindowMs = deps.rateWindowMs ?? DEFAULT_RATE_WINDOW_MS;
  const rateMax = deps.rateMax ?? DEFAULT_RATE_MAX;

  const cache = new Map();
  const ipBuckets = new Map();

  function isRateLimited(ip) {
    const now = Date.now();
    const entry = ipBuckets.get(ip);
    if (!entry || now - entry.windowStart > rateWindowMs) {
      ipBuckets.set(ip, { windowStart: now, count: 1 });
      return false;
    }
    entry.count += 1;
    return entry.count > rateMax;
  }

  return async function handler(req, res) {
    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed" });
      return;
    }

    const rawBody = typeof req.body === "string" ? req.body : JSON.stringify(req.body || {});
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      res.status(413).json({ error: "Payload too large" });
      return;
    }

    let payload;
    try {
      payload = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    } catch {
      res.status(400).json({ error: "Invalid JSON body" });
      return;
    }

    const { facts, level = "regular", language = "en", templatesOnly = false } = payload || {};
    if (!facts || !facts.decisionId || !facts.bowler) {
      res.status(400).json({ error: "Missing required facts payload" });
      return;
    }

    const lvl = ["newbie", "regular", "nerd"].includes(level) ? level : "regular";
    const lang = language === "hinglish" ? "hinglish" : "en";
    const templateText = renderTemplate(facts, lvl, lang);

    if (templatesOnly) {
      res.status(200).json({
        text: templateText,
        source: "template",
        cached: false,
        validated: true,
        validationRejected: false,
      });
      return;
    }

    const cacheKey = `${facts.decisionId}::${lvl}::${lang}`;
    if (cache.has(cacheKey)) {
      const hit = cache.get(cacheKey);
      res.status(200).json({ ...hit, cached: true });
      return;
    }

    const clientIp =
      (req.headers?.["x-forwarded-for"] || "").split(",")[0].trim() ||
      req.socket?.remoteAddress ||
      "unknown";
    if (isRateLimited(clientIp)) {
      res.status(429).json({
        error: "Rate limit exceeded; serving template fallback.",
        text: templateText,
        source: "template",
        cached: false,
        validated: true,
        rateLimited: true,
      });
      return;
    }

    const env = getEnv();
    const groqKey = env.GROQ_API_KEY;
    const groqModel = env.GROQ_MODEL;
    const geminiKey = env.GEMINI_API_KEY;
    const geminiModel = env.GEMINI_MODEL;

    const { systemPrompt, userPrompt } = buildPrompts(facts, lvl, lang);
    let validationRejected = false;
    let rejectionReason = null;

    const providers = [];
    if (groqKey && groqModel && !groqKey.startsWith("your_")) {
      providers.push({ name: "groq", fn: () => callGroq({ fetchImpl, apiKey: groqKey, model: groqModel, systemPrompt, userPrompt, timeoutMs }) });
    }
    if (geminiKey && geminiModel && !geminiKey.startsWith("your_")) {
      providers.push({ name: "gemini", fn: () => callGemini({ fetchImpl, apiKey: geminiKey, model: geminiModel, systemPrompt, userPrompt, timeoutMs }) });
    }

    for (const provider of providers) {
      try {
        const candidateText = await provider.fn();
        const verdict = validateExplanation(candidateText, facts);
        if (verdict.ok) {
          const result = {
            text: verdict.text,
            source: provider.name,
            cached: false,
            validated: true,
            validationRejected: false,
          };
          cache.set(cacheKey, result);
          res.status(200).json(result);
          return;
        }
        validationRejected = true;
        rejectionReason = verdict.reason;
      } catch {
        // Provider error or timeout; proceed to next provider in chain.
      }
    }

    // Fallback to deterministic template
    const fallbackResult = {
      text: templateText,
      source: "template",
      cached: false,
      validated: true,
      validationRejected,
      rejectionReason,
    };
    res.status(200).json(fallbackResult);
  };
}

export default createExplainHandler();
