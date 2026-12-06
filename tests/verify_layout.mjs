import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildMatchTimeline } from "../web/engine/match_state.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SHOT_DIR = path.join(ROOT, "local_review", "screenshots");
fs.mkdirSync(SHOT_DIR, { recursive: true });

const matchJson = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
const metricsJson = JSON.parse(fs.readFileSync(path.join(ROOT, "metrics.json"), "utf8"));
const pregenJson = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/pregenerated.json"), "utf8"));
const timeline = buildMatchTimeline(matchJson);
const firstMissingSlot = (() => {
  for (let idx = 0; idx < timeline.keyMoments.length; idx++) {
    const km = timeline.keyMoments[idx];
    for (const lvl of ["regular", "nerd", "newbie"]) {
      for (const lang of ["hinglish", "en"]) {
        if (!pregenJson.entries?.[`${km.id}::${lvl}::${lang}`]) {
          return { keyMomentNum: idx + 1, level: lvl, language: lang };
        }
      }
    }
  }
  return null;
})();
const firstKeyPre = timeline.keyMoments[0].preOverSnapshot;
const expectedScore = `${firstKeyPre.scoreRuns}/${firstKeyPre.wicketsDown}`;
const expectedOvers = `(${firstKeyPre.oversDisplay})`;

const BASE_URL = process.env.VERIFY_URL || "http://127.0.0.1:3000";

const VIEWPORTS = [
  { name: "360x640", width: 360, height: 640, isMobile: true, hasTouch: true },
  { name: "390x844", width: 390, height: 844, isMobile: true, hasTouch: true },
  { name: "430x932", width: 430, height: 932, isMobile: true, hasTouch: true },
  { name: "1440x900", width: 1440, height: 900, isMobile: false, hasTouch: false },
];

async function checkLayoutMetrics(page, activeScreenSelector = null) {
  return page.evaluate(({ activeScreenSelector }) => {
    const doc = document.documentElement;
    const scrollWidth = doc.scrollWidth;
    const clientWidth = doc.clientWidth;
    const scrollHeight = doc.scrollHeight;

    const interactive = Array.from(
      document.querySelectorAll("button, a, summary, input[type='checkbox']")
    );
    const smallTargets = [];
    for (const node of interactive) {
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const style = window.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") continue;
      if (node.tagName === "INPUT" && node.closest("label.toggle-chip")) {
        const lblRect = node.closest("label.toggle-chip").getBoundingClientRect();
        if (lblRect.height < 44 || lblRect.width < 44) {
          smallTargets.push({ id: node.id, tag: "LABEL", w: lblRect.width, h: lblRect.height });
        }
        continue;
      }
      if (rect.height < 43.5 || rect.width < 43.5) {
        smallTargets.push({
          id: node.id || node.textContent?.trim().slice(0, 24),
          tag: node.tagName,
          w: Math.round(rect.width),
          h: Math.round(rect.height),
        });
      }
    }

    let lastAboveBar = null;
    if (activeScreenSelector) {
      const screen = document.querySelector(activeScreenSelector);
      const bar = screen?.querySelector(".sticky-bar");
      if (screen && bar) {
        window.scrollTo(0, document.body.scrollHeight);
        const barRect = bar.getBoundingClientRect();
        const children = Array.from(screen.children).filter(
          (c) => !c.classList.contains("sticky-bar") && !c.classList.contains("hidden")
        );
        const lastContent = children[children.length - 1];
        if (lastContent) {
          const lastRect = lastContent.getBoundingClientRect();
          lastAboveBar = {
            lastBottom: Math.round(lastRect.bottom),
            barTop: Math.round(barRect.top),
            fitsAboveBar: lastRect.bottom <= barRect.top + 1,
          };
        }
        window.scrollTo(0, 0);
      }
    }

    return {
      scrollWidth,
      clientWidth,
      scrollHeight,
      noOverflow: scrollWidth <= clientWidth,
      smallTargets,
      lastAboveBar,
    };
  }, { activeScreenSelector });
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  const results = [];

  try {
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        isMobile: vp.isMobile,
        hasTouch: vp.hasTouch,
      });
      const page = await context.newPage();

      // 1. Landing ("/")
      await page.goto(BASE_URL + "/", { waitUntil: "networkidle" });
      await page.waitForSelector("#landingScreen:not(.hidden)");
      const landingOnly = await page.evaluate(() => ({
        title: document.title,
        brand: document.querySelector(".brand-tag")?.textContent?.trim(),
        appHeading: document.getElementById("appHeading")?.textContent?.trim(),
        previewText: document.getElementById("previewText")?.textContent || "",
        landingVisible: !document.getElementById("landingScreen").classList.contains("hidden"),
        demoHidden: document.getElementById("demoScreen").classList.contains("hidden"),
        howHidden: document.getElementById("howScreen").classList.contains("hidden"),
      }));
      assert.equal(landingOnly.title, "Decision Time");
      assert.equal(landingOnly.brand, "Decision Time");
      assert.equal(landingOnly.appHeading, "Decision Time");
      assert.doesNotMatch(landingOnly.previewText, /\b(he|him|his|she|her|hers|himself|herself)\b/i);
      assert.deepEqual(
        {
          landingVisible: landingOnly.landingVisible,
          demoHidden: landingOnly.demoHidden,
          howHidden: landingOnly.howHidden,
        },
        { landingVisible: true, demoHidden: true, howHidden: true }
      );

      const landingCheck = await checkLayoutMetrics(page);
      assert.equal(landingCheck.noOverflow, true, `${vp.name} landing horizontal overflow`);
      assert.deepEqual(landingCheck.smallTargets, [], `${vp.name} landing small targets`);
      await page.screenshot({ path: path.join(SHOT_DIR, `landing_${vp.name}.png`) });

      // 2. Landing "How it works" opens #how -> then "Try the demo" opens #demo
      await page.click("#landingHowBtn");
      await page.waitForSelector("#howScreen:not(.hidden)");
      assert.equal(await page.evaluate(() => window.location.hash), "#how");
      await page.click("#howTryDemoBtn");
      await page.waitForSelector("#demoScreen:not(.hidden)");
      assert.equal(await page.evaluate(() => window.location.hash), "#demo");

      // Go back to "/" and test "Try the demo"
      await page.goto(BASE_URL + "/", { waitUntil: "networkidle" });
      await page.click("#tryDemoBtn");
      await page.waitForSelector("#demoScreen:not(.hidden)");
      await page.waitForFunction(() =>
        document.getElementById("decisionHeadline")?.textContent?.includes("Start of over 5")
      );
      await page.waitForTimeout(220);

      // Verify only #demoScreen is shown (neither #landingScreen nor #howScreen) and no visible focus ring on programmatic focus
      const demoScreenCheck = await page.evaluate(() => {
        const active = document.activeElement;
        const focusOutline = active ? window.getComputedStyle(active).outlineStyle : "";
        return {
          landingHidden: document.getElementById("landingScreen").classList.contains("hidden"),
          demoVisible: !document.getElementById("demoScreen").classList.contains("hidden"),
          howHidden: document.getElementById("howScreen").classList.contains("hidden"),
          activeId: active?.id,
          focusOutline,
          frameWidth: Math.round(document.getElementById("mainFrame").getBoundingClientRect().width),
        };
      });
      assert.equal(demoScreenCheck.landingHidden, true);
      assert.equal(demoScreenCheck.demoVisible, true);
      assert.equal(demoScreenCheck.howHidden, true);
      assert.equal(demoScreenCheck.activeId, "appHeading");
      assert.equal(demoScreenCheck.focusOutline, "none");
      assert.ok(demoScreenCheck.frameWidth <= 422, `${vp.name} frame wider than 420px: ${demoScreenCheck.frameWidth}`);

      const stripAndCard = await page.evaluate(() => ({
        score: document.getElementById("scoreDisplay")?.textContent,
        overs: document.getElementById("oversDisplay")?.textContent,
      }));
      assert.equal(stripAndCard.score, expectedScore);
      assert.equal(stripAndCard.overs, expectedOvers);

      if (vp.name === "390x844") {
        const foldCheck = await page.evaluate(() => {
          const barTop = document.querySelector("#demoScreen .sticky-bar").getBoundingClientRect().top;
          return ["scoreDisplay", "decisionHeadline", "explanationText", "topReasonLabel"].map((id) => {
            const r = document.getElementById(id).getBoundingClientRect();
            return { id, bottom: Math.round(r.bottom), barTop: Math.round(barTop), ok: r.bottom <= barTop };
          });
        });
        for (const item of foldCheck) {
          assert.equal(item.ok, true, `390x844 item ${item.id} below sticky bar: ${JSON.stringify(item)}`);
        }
      }

      const demoCheck = await checkLayoutMetrics(page, "#demoScreen");
      assert.equal(demoCheck.noOverflow, true, `${vp.name} #demo horizontal overflow`);
      assert.deepEqual(demoCheck.smallTargets, [], `${vp.name} #demo small targets`);
      assert.equal(demoCheck.lastAboveBar?.fitsAboveBar, true, `${vp.name} #demo obscured by sticky bar`);
      await page.screenshot({ path: path.join(SHOT_DIR, `decision_${vp.name}.png`) });

      // 3. Settings sheet
      await page.click("#settingsBtn");
      await page.waitForSelector("#settingsSheet:not(.hidden)");
      const settingsCheck = await checkLayoutMetrics(page);
      assert.equal(settingsCheck.noOverflow, true, `${vp.name} settings overflow`);
      assert.deepEqual(settingsCheck.smallTargets, [], `${vp.name} settings small targets`);
      await page.screenshot({ path: path.join(SHOT_DIR, `settings_${vp.name}.png`) });
      await page.click("#closeSheetBtn");

      // 4. Header info button opens #how -> verify same frame & header classes + ablation values + state preservation
      await page.click("#nextDecisionBtn");
      await page.waitForFunction(() =>
        document.getElementById("decisionCounterBadge")?.textContent?.includes("Decision 2 of")
      );
      await page.click("#settingsBtn");
      await page.click("#langHiBtn");
      await page.click(".level-btn[data-level='nerd']");
      await page.click("#closeSheetBtn");

      const preHowState = await page.evaluate(() => ({
        headline: document.getElementById("decisionHeadline")?.textContent,
        source: document.getElementById("sourceBadge")?.textContent?.replace(/^Source:\s*/, ""),
      }));

      await page.click("#infoBtn");
      await page.waitForSelector("#howScreen:not(.hidden)");
      await page.waitForTimeout(220);

      const howScreenCheck = await page.evaluate(() => {
        const active = document.activeElement;
        const how = document.getElementById("howScreen");
        const demo = document.getElementById("demoScreen");
        return {
          hash: window.location.hash,
          landingHidden: document.getElementById("landingScreen").classList.contains("hidden"),
          demoHidden: demo.classList.contains("hidden"),
          howVisible: !how.classList.contains("hidden"),
          sameFrameParent: how.parentElement === demo.parentElement && how.parentElement.classList.contains("phone-frame"),
          hasSameHeaderClass: Boolean(how.querySelector(":scope > header.slim-header")) && Boolean(demo.querySelector(":scope > header.slim-header")),
          panelSource: how.querySelector(".how-explain-source")?.textContent,
          activeId: active?.id,
          focusOutline: active ? window.getComputedStyle(active).outlineStyle : "",
          ablationRows: Array.from(how.querySelectorAll(".ablation-mini")).map((node) => ({
            id: node.getAttribute("data-ablation-id"),
            text: node.textContent,
          })),
        };
      });

      assert.equal(howScreenCheck.hash, "#how");
      assert.equal(howScreenCheck.landingHidden, true);
      assert.equal(howScreenCheck.demoHidden, true);
      assert.equal(howScreenCheck.howVisible, true);
      assert.equal(howScreenCheck.sameFrameParent, true);
      assert.equal(howScreenCheck.hasSameHeaderClass, true);
      assert.equal(howScreenCheck.panelSource, preHowState.source);
      assert.equal(howScreenCheck.activeId, "howHeading");
      assert.equal(howScreenCheck.focusOutline, "none");

      // Confirm ablation values match metrics.json exactly
      assert.equal(howScreenCheck.ablationRows.length, metricsJson.modelB.ablation.length);
      for (const expectedRow of metricsJson.modelB.ablation) {
        const rendered = howScreenCheck.ablationRows.find((r) => r.id === expectedRow.id);
        assert.ok(rendered, `Missing ablation row ${expectedRow.id}`);
        assert.ok(rendered.text.includes(expectedRow.testLogLoss.toFixed(5)), `Missing LL in ${expectedRow.id}`);
      }

      const howCheck = await checkLayoutMetrics(page, "#howScreen");
      assert.equal(howCheck.noOverflow, true, `${vp.name} #how horizontal overflow`);
      assert.deepEqual(howCheck.smallTargets, [], `${vp.name} #how small targets`);
      assert.equal(howCheck.lastAboveBar?.fitsAboveBar, true, `${vp.name} #how obscured by sticky bar`);
      await page.screenshot({ path: path.join(SHOT_DIR, `how_it_works_${vp.name}.png`) });

      // 5. Back arrow returns to #demo with Decision 2, Hinglish, Nerd preserved, and browser forward/back work
      await page.click("#howBackBtn");
      await page.waitForSelector("#demoScreen:not(.hidden)");
      const postBackState = await page.evaluate(() => ({
        hash: window.location.hash,
        headline: document.getElementById("decisionHeadline")?.textContent,
        langHiActive: document.getElementById("langHiBtn").classList.contains("active"),
        nerdActive: document.querySelector(".level-btn[data-level='nerd']").classList.contains("active"),
      }));
      assert.equal(postBackState.hash, "#demo");
      assert.equal(postBackState.headline, preHowState.headline);
      assert.equal(postBackState.langHiActive, true);
      assert.equal(postBackState.nerdActive, true);

      await page.goForward();
      await page.waitForSelector("#howScreen:not(.hidden)");
      await page.goBack();
      await page.waitForSelector("#demoScreen:not(.hidden)");

      // Direct links to /#demo and /#how
      await page.goto(BASE_URL + "/#how", { waitUntil: "networkidle" });
      await page.waitForSelector("#howScreen:not(.hidden)");
      await page.goto(BASE_URL + "/#demo", { waitUntil: "networkidle" });
      await page.waitForSelector("#demoScreen:not(.hidden)");

      results.push({
        viewport: vp.name,
        landingOverflow: !landingCheck.noOverflow,
        demoOverflow: !demoCheck.noOverflow,
        howOverflow: !howCheck.noOverflow,
        smallTargets: landingCheck.smallTargets.length + demoCheck.smallTargets.length + howCheck.smallTargets.length,
        demoAboveBar: demoCheck.lastAboveBar?.fitsAboveBar,
        howAboveBar: howCheck.lastAboveBar?.fitsAboveBar,
      });

      await context.close();
    }

    // Fallback check with /api/explain network blocked (pregenerated -> template, Templates only, Try to break it)
    const fallbackCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const fallbackPage = await fallbackCtx.newPage();
    let interceptedExplainCalls = 0;
    await fallbackPage.route("**/api/explain", (route) => {
      interceptedExplainCalls += 1;
      route.abort();
    });
    await fallbackPage.goto(BASE_URL + "/#demo", { waitUntil: "networkidle" });
    await fallbackPage.waitForSelector("#demoScreen:not(.hidden)");
    await fallbackPage.waitForFunction(() =>
      document.getElementById("sourceBadge")?.textContent?.includes("pre-generated (Groq)")
    );

    // Move to the first key moment + level + language absent from pregenerated.json so /api/explain aborts -> template fallback
    assert.ok(firstMissingSlot, "Expected at least one non-pregenerated slot to test live/offline fallback");
    for (let step = 1; step < firstMissingSlot.keyMomentNum; step++) {
      await fallbackPage.click("#nextDecisionBtn");
      await fallbackPage.waitForFunction(
        (n) => document.getElementById("decisionCounterBadge")?.textContent?.includes(`Decision ${n} of`),
        step + 1
      );
    }
    await fallbackPage.click("#settingsBtn");
    await fallbackPage.click(firstMissingSlot.language === "hinglish" ? "#langHiBtn" : "#langEnBtn");
    await fallbackPage.click(`.level-btn[data-level='${firstMissingSlot.level}']`);
    await fallbackPage.click("#closeSheetBtn");
    await fallbackPage.waitForFunction(() =>
      document.getElementById("sourceBadge")?.textContent === "Source: template"
    );
    assert.ok(interceptedExplainCalls >= 1, "Expected blocked /api/explain fallback to trigger");

    // "Try to break it" works with network blocked (localized Hinglish verdict lines)
    await fallbackPage.click("#breakItBtn");
    await fallbackPage.waitForSelector("#breakItResult:not(.hidden)");
    const breakText = await fallbackPage.textContent("#breakItResult");
    assert.match(breakText, /REJECTED/);
    assert.match(breakText, /Iski jagah dikhaya gaya safe template:/);

    // Step through remaining balls of the current over to verify Hinglish "Did it work?" card renders cleanly without overflow/ordinals
    for (let b = 0; b < 7; b++) {
      const outcomeVisible = await fallbackPage.evaluate(
        () => !document.getElementById("overOutcomeCard")?.classList.contains("hidden")
      );
      if (outcomeVisible) break;
      await fallbackPage.click("#nextBallBtn");
    }
    await fallbackPage.waitForSelector("#overOutcomeCard:not(.hidden)");
    const hiOutcome = await fallbackPage.evaluate(() => ({
      badge: document.getElementById("outcomeBadge")?.textContent,
      sample: document.getElementById("outcomeSampleBadge")?.textContent,
      text: document.getElementById("overOutcomeCard")?.textContent || "",
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    assert.equal(hiOutcome.badge, "Kya yeh kaam aaya?");
    assert.equal(hiOutcome.sample, "Ek over chhota sample hai");
    assert.doesNotMatch(hiOutcome.text, /\b\d+(?:st|nd|rd|th)\b/i);
    assert.equal(hiOutcome.overflow, false, "Hinglish outcome card caused horizontal overflow");
    await fallbackPage.screenshot({ path: path.join(SHOT_DIR, "hinglish_outcome_390x844.png") });

    // "Templates only" forces template source even on pre-generated Decision 1
    await fallbackPage.click("#settingsBtn");
    await fallbackPage.check("#templatesOnlyToggle");
    await fallbackPage.click("#resetBtn");
    await fallbackPage.waitForFunction(() =>
      document.getElementById("sourceBadge")?.textContent === "Source: template"
    );
    await fallbackCtx.close();

    console.log("PLAYWRIGHT 3-SCREEN & NETWORK-BLOCKED FALLBACK VERIFICATION PASSED:");
    console.table(results);
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
