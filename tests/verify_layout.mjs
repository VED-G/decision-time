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
const timeline = buildMatchTimeline(matchJson);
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

async function checkLayoutMetrics(page, { checkStickyOverlap = false } = {}) {
  return page.evaluate(({ checkStickyOverlap }) => {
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
      // Checkbox inside label.toggle-chip inherits 44px tap target from its label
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
    if (checkStickyOverlap) {
      const bar = document.querySelector(".sticky-bar");
      const how = document.querySelector("#howPanel");
      if (bar && how) {
        window.scrollTo(0, document.body.scrollHeight);
        const barRect = bar.getBoundingClientRect();
        const howRect = how.getBoundingClientRect();
        lastAboveBar = {
          howBottom: Math.round(howRect.bottom),
          barTop: Math.round(barRect.top),
          fitsAboveBar: howRect.bottom <= barRect.top + 1,
        };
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
  }, { checkStickyOverlap });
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

      // 1. Landing screen
      await page.goto(BASE_URL + "/", { waitUntil: "networkidle" });
      await page.waitForSelector("#landingScreen:not(.hidden)");
      const landingCheck = await checkLayoutMetrics(page);
      assert.equal(landingCheck.noOverflow, true, `${vp.name} landing horizontal overflow: ${landingCheck.scrollWidth} > ${landingCheck.clientWidth}`);
      assert.deepEqual(landingCheck.smallTargets, [], `${vp.name} landing small tap targets: ${JSON.stringify(landingCheck.smallTargets)}`);

      const landingShot = path.join(SHOT_DIR, `landing_${vp.name}.png`);
      await page.screenshot({ path: landingShot });

      // 2. Click "Try the demo" -> opens #demo on Decision 1, moves focus to #appHeading
      await page.click("#tryDemoBtn");
      await page.waitForSelector("#appScreen:not(.hidden)");
      await page.waitForFunction(() => document.getElementById("decisionHeadline")?.textContent?.includes("Start of over 5"));
      await page.waitForTimeout(260);

      const activeId = await page.evaluate(() => document.activeElement?.id);
      assert.equal(activeId, "appHeading", `${vp.name} focus did not move to appHeading`);

      const stripAndCard = await page.evaluate(() => ({
        score: document.getElementById("scoreDisplay")?.textContent,
        overs: document.getElementById("oversDisplay")?.textContent,
        cardSource: document.getElementById("sourceBadge")?.textContent?.replace(/^Source:\s*/, ""),
        panelSource: document.querySelector(".how-explain-source")?.textContent,
      }));
      assert.equal(stripAndCard.score, expectedScore);
      assert.equal(stripAndCard.overs, expectedOvers);
      assert.equal(stripAndCard.panelSource, stripAndCard.cardSource);

      // On 390x844 verify key first-screen items sit above the sticky bar
      if (vp.name === "390x844") {
        const foldCheck = await page.evaluate(() => {
          const barTop = document.querySelector(".sticky-bar").getBoundingClientRect().top;
          const ids = ["scoreDisplay", "decisionHeadline", "explanationText", "topReasonLabel"];
          return ids.map((id) => {
            const r = document.getElementById(id).getBoundingClientRect();
            return { id, top: Math.round(r.top), bottom: Math.round(r.bottom), barTop: Math.round(barTop), visibleAboveBar: r.bottom <= barTop };
          });
        });
        for (const item of foldCheck) {
          assert.equal(item.visibleAboveBar, true, `390x844 item ${item.id} below sticky bar: ${JSON.stringify(item)}`);
        }
      }

      const appCheck = await checkLayoutMetrics(page, { checkStickyOverlap: vp.isMobile });
      assert.equal(appCheck.noOverflow, true, `${vp.name} app horizontal overflow: ${appCheck.scrollWidth} > ${appCheck.clientWidth}`);
      assert.deepEqual(appCheck.smallTargets, [], `${vp.name} app small tap targets: ${JSON.stringify(appCheck.smallTargets)}`);
      if (vp.isMobile) {
        assert.equal(appCheck.lastAboveBar?.fitsAboveBar, true, `${vp.name} last element obscured by sticky bar: ${JSON.stringify(appCheck.lastAboveBar)}`);
      }

      const decisionShot = path.join(SHOT_DIR, `decision_${vp.name}.png`);
      await page.screenshot({ path: decisionShot });

      // 3. Settings sheet
      await page.click("#settingsBtn");
      await page.waitForSelector("#settingsSheet:not(.hidden)");
      const settingsCheck = await checkLayoutMetrics(page);
      assert.equal(settingsCheck.noOverflow, true, `${vp.name} settings overflow`);
      assert.deepEqual(settingsCheck.smallTargets, [], `${vp.name} settings small targets: ${JSON.stringify(settingsCheck.smallTargets)}`);
      const settingsShot = path.join(SHOT_DIR, `settings_${vp.name}.png`);
      await page.screenshot({ path: settingsShot });
      await page.click("#closeSheetBtn");

      // 4. How-it-works panel
      if (vp.isMobile) {
        await page.click("#howPanel summary");
        await page.locator("#howPanel").scrollIntoViewIfNeeded();
      } else {
        await page.locator("#desktopHowDock").scrollIntoViewIfNeeded();
      }
      const howShot = path.join(SHOT_DIR, `how_it_works_${vp.name}.png`);
      await page.screenshot({ path: howShot });

      // 5. Back button returns to landing, and direct /#demo opens app immediately
      await page.goBack();
      await page.waitForSelector("#landingScreen:not(.hidden)");
      await page.goto(BASE_URL + "/#demo", { waitUntil: "networkidle" });
      await page.waitForSelector("#appScreen:not(.hidden)");

      results.push({
        viewport: vp.name,
        landingOverflow: !landingCheck.noOverflow,
        landingScrollHeight: landingCheck.scrollHeight,
        appOverflow: !appCheck.noOverflow,
        smallTargetsCount: appCheck.smallTargets.length + landingCheck.smallTargets.length,
        lastAboveBar: appCheck.lastAboveBar,
      });

      await context.close();
    }

    console.log("PLAYWRIGHT VERIFICATION PASSED:");
    console.table(results);
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
