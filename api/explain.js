import { validateExplanation, LEVEL_CAPS, splitSentences } from "../web/engine/validator.js";
import { renderTemplate } from "../web/engine/templates.js";
import { API_LIMITS, getReasonLabel } from "../web/engine/config.js";

const MAX_BODY_BYTES = API_LIMITS.maxInputBytes;
const DEFAULT_TIMEOUT_MS = API_LIMITS.timeoutMs;
const DEFAULT_RATE_WINDOW_MS = API_LIMITS.rateLimitWindowMs;
const DEFAULT_RATE_MAX = API_LIMITS.rateLimitMaxPerIp;
const DEFAULT_DAILY_CAP = API_LIMITS.dailyRequestCap;
const MAX_OUTPUT_TOKENS = API_LIMITS.maxOutputTokens;

function buildPrompts(facts, level, language, llmMode, baselineTemplate) {
  const caps = LEVEL_CAPS[level] || LEVEL_CAPS.regular;
  const allowedIds = facts.allowedReasonIds || [facts.topReasonId].filter(Boolean);
  const allowedListText = allowedIds
    .map((id) => {
      if (id === "dew") return `"dew": heavy dew assumption (spin harder to grip)`;
      if (id === "wind") return `"wind": breezy crosswind assumption`;
      return `"${id}": ${getReasonLabel(id, level, language)}`;
    })
    .join("; ");

  const levelGuide = {
    newbie: `Max ${caps.maxSentences} short sentences and under 30 words. Use plain everyday words (e.g. "first 6 overs", "left-hander", "4-over limit"). NEVER use words like phase, quota, weight, probability, model, or matchup.`,
    regular: `Max ${caps.maxSentences} short sentences and under 45 words. Plain T20 talk; NEVER use words like phase, quota, weight, probability, model, or matchup.`,
    nerd: `Max ${caps.maxSentences} sentences and under 70 words. Analytical style referencing only provided percentages/rates.`,
  }[level] || `Max ${caps.maxSentences} sentences.`;

  const langGuide =
    language === "hinglish"
      ? "Write in natural spoken Roman-script Hinglish (not formal Hindi). Hedge with 'shayad', 'lagta hai', or 'ho sakta hai' ONLY — NEVER use English hedge words like 'likely' or 'probably', and NEVER use words like 'drive', 'inference', 'probability', or 'factor share'."
      : "Write in clear English. Include a hedge like 'likely' or 'probably'.";

  if (llmMode !== "freeform") {
    const systemPrompt = [
      `You are in SAFE PARAPHRASE MODE. Rewrite only. Do not add new sentences, advice or opinions.`,
      `Keep the exact same sentence count as the baseline text and never add any new cause, number, or player name.`,
      `Return ONLY valid JSON: {"text": "...", "reasons_used": ["<reason_id>"]}.`,
      `ALLOWED reasons_used IDs: [${allowedListText}].`,
      `FORBIDDEN: adding any new cause (like "manage pressure", "rattle the batters", "tie the batter down", "break the partnership"), advice, or filler commentary.`,
      `Never use gendered pronouns. Refer to people by name or role.`,
      levelGuide,
      langGuide,
    ].join(" ");

    const baseCount = splitSentences(baselineTemplate).length;
    const userPrompt = `Baseline text (exact sentence count required: ${baseCount}):\n"${baselineTemplate}"\n\nAllowed reason IDs: ${JSON.stringify(allowedIds)}\nAllowed names: ${JSON.stringify(facts.allowedNames)}\nAllowed numbers: ${JSON.stringify(facts.allowedNumbers)}\n\nRewrite ONLY those ${baseCount} sentence(s). Return JSON {"text": "...", "reasons_used": [...]} keeping the exact same sentence count, facts, and causes.`;
    return { systemPrompt, userPrompt };
  }

  const systemPrompt = [
    `Return ONLY valid JSON: {"text": "...", "reasons_used": ["<reason_id>"]}.`,
    `ALLOWED reasons_used IDs (ONLY these causes may be mentioned): [${allowedListText}].`,
    `STRICTLY FORBIDDEN: inventing any other cause (such as "manage pressure", "rattle the batters", "tie the batter down", "break the partnership", "gut feel"), inventing numbers, inventing player/team names, or mentioning future events.`,
    `Never claim to know the captain's mind. Never use gendered pronouns. Refer to people by name or role.`,
    levelGuide,
    langGuide,
  ].join(" ");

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
    typicalChoiceOnly: facts.typicalChoiceOnly,
    topReasonId: facts.topReasonId,
    topReasonLabel: facts.topReasonLabel,
    topReasonPct: facts.topReasonPct,
    choiceProbPct: facts.choiceProbPct,
    alternatives: facts.alternatives,
    allowedReasonIds: allowedIds,
    domainRules: (facts.domainRules || []).map((r) => ({ id: r.id, text: r.text })),
    weightsSource: facts.weightsSource,
  };

  const userPrompt = `Facts JSON:\n${JSON.stringify(compactFacts)}\n\nReturn JSON {"text": "...", "reasons_used": [...]} using ONLY allowed reasons and facts.`;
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
        temperature: 0.2,
      }),
    },
    timeoutMs
  );
  if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text || typeof text !== "string") throw new Error("Groq empty response");
  return text.trim();
}

async function callGemini({ fetchImpl, apiKey, model, systemPrompt, userPrompt, timeoutMs }) {
  const generationConfig = {
    temperature: 0.2,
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
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || "").join(" ").trim();
  if (!text) throw new Error("Gemini empty response");
  return text;
}

export function createExplainHandler(deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const getEnv = deps.getEnv || (() => process.env);
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const rateWindowMs = deps.rateWindowMs ?? DEFAULT_RATE_WINDOW_MS;
  const rateMax = deps.rateMax ?? DEFAULT_RATE_MAX;
  const dailyRequestCap = deps.dailyRequestCap ?? DEFAULT_DAILY_CAP;

  const cache = new Map();
  const ipBuckets = new Map();
  let dailyBucket = { day: new Date().toISOString().slice(0, 10), count: 0 };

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

  function consumeDailyQuota() {
    const today = new Date().toISOString().slice(0, 10);
    if (dailyBucket.day !== today) {
      dailyBucket = { day: today, count: 0 };
    }
    if (dailyBucket.count >= dailyRequestCap) {
      return false;
    }
    dailyBucket.count += 1;
    return true;
  }

  return async function handler(req, res) {
    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed" });
      return;
    }

    let incomingBody;
    try {
      incomingBody = req.body;
    } catch {
      res.status(400).json({ error: "Invalid JSON body" });
      return;
    }

    if (Buffer.isBuffer(incomingBody)) {
      incomingBody = incomingBody.toString("utf8");
    }

    const rawBody =
      typeof incomingBody === "string"
        ? incomingBody
        : JSON.stringify(incomingBody === undefined || incomingBody === null ? {} : incomingBody);
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      res.status(413).json({ error: "Payload too large" });
      return;
    }

    let payload;
    try {
      payload = typeof incomingBody === "string" ? JSON.parse(incomingBody) : incomingBody;
    } catch {
      res.status(400).json({ error: "Invalid JSON body" });
      return;
    }

    const env = getEnv();
    const {
      facts,
      level = "regular",
      language = "en",
      templatesOnly = false,
      llmMode: bodyMode = null,
    } = payload || {};

    if (!facts || !facts.decisionId || !facts.bowler || facts.decisionType === "opening_spell") {
      res.status(400).json({ error: "Missing or non-explainable decision facts" });
      return;
    }

    const lvl = ["newbie", "regular", "nerd"].includes(level) ? level : "regular";
    const lang = language === "hinglish" ? "hinglish" : "en";
    const llmMode = bodyMode === "freeform" || env.LLM_MODE === "freeform" ? "freeform" : "paraphrase";
    const templateText = renderTemplate(facts, lvl, lang);
    const defaultReasons = facts.topReasonId ? [facts.topReasonId] : [];

    if (templatesOnly || facts.typicalChoiceOnly) {
      res.status(200).json({
        text: templateText,
        reasonsUsed: defaultReasons,
        source: "template",
        llmMode,
        cached: false,
        validated: true,
        validationRejected: false,
      });
      return;
    }

    const cacheKey = `${facts.decisionId}::${lvl}::${lang}::${llmMode}`;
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
        reasonsUsed: defaultReasons,
        source: "template",
        llmMode,
        cached: false,
        validated: true,
        rateLimited: true,
      });
      return;
    }

    const groqKey = env.GROQ_API_KEY;
    const groqModel = env.GROQ_MODEL;
    const geminiKey = env.GEMINI_API_KEY;
    const geminiModel = env.GEMINI_MODEL;

    const hasAnyKey =
      (groqKey && groqModel && !groqKey.startsWith("your_")) ||
      (geminiKey && geminiModel && !geminiKey.startsWith("your_"));

    if (hasAnyKey && !consumeDailyQuota()) {
      res.status(200).json({
        text: templateText,
        reasonsUsed: defaultReasons,
        source: "template",
        llmMode,
        cached: false,
        validated: true,
        dailyCapReached: true,
      });
      return;
    }

    const { systemPrompt, userPrompt } = buildPrompts(facts, lvl, lang, llmMode, templateText);
    let validationRejected = false;
    let rejectionReason = null;

    const providers = [];
    if (groqKey && groqModel && !groqKey.startsWith("your_")) {
      providers.push({
        name: "groq",
        fn: () => callGroq({ fetchImpl, apiKey: groqKey, model: groqModel, systemPrompt, userPrompt, timeoutMs }),
      });
    }
    if (geminiKey && geminiModel && !geminiKey.startsWith("your_")) {
      providers.push({
        name: "gemini",
        fn: () => callGemini({ fetchImpl, apiKey: geminiKey, model: geminiModel, systemPrompt, userPrompt, timeoutMs }),
      });
    }

    for (const provider of providers) {
      try {
        const candidateRaw = await provider.fn();
        const verdict = validateExplanation(candidateRaw, facts, {
          level: lvl,
          language: lang,
          llmMode,
          baselineText: templateText,
          requireReasonsUsed: true,
        });
        if (verdict.ok) {
          const result = {
            text: verdict.text,
            reasonsUsed: verdict.reasonsUsed || defaultReasons,
            source: provider.name,
            llmMode,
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

    const fallbackResult = {
      text: templateText,
      reasonsUsed: defaultReasons,
      source: "template",
      llmMode,
      cached: false,
      validated: true,
      validationRejected,
      rejectionReason,
    };
    res.status(200).json(fallbackResult);
  };
}

export default createExplainHandler();
