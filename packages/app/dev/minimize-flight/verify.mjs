import { chromium } from "@playwright/test";

const URL = "http://127.0.0.1:5199/";
const errors = [];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
page.on("pageerror", (e) => errors.push(String(e)));

await page.goto(URL, { waitUntil: "networkidle" });
await page.waitForSelector('[data-floating-zone] [data-zone-card]');

const transformOf = (sel) =>
  page.$eval(sel, (el) => getComputedStyle(el).transform).catch(() => null);

async function minimizeAndVerify(scopeSel, pillKey, shotName) {
  const minimizeBtn = `${scopeSel} [aria-label="Minimize panel"]`;
  await page.waitForSelector(minimizeBtn);
  await page.click(minimizeBtn);

  // Ghost appears immediately.
  await page.waitForSelector("[data-minimize-flight]", { timeout: 1000 });
  const t0 = await transformOf("[data-minimize-flight]");
  await page.screenshot({ path: `/tmp/${shotName}-start.png` });

  // Mid-flight: transform must differ from the start (it is animating).
  await page.waitForTimeout(120);
  const t1 = await transformOf("[data-minimize-flight]");
  await page.screenshot({ path: `/tmp/${shotName}-mid.png` });

  // Lands: ghost removed, pill present.
  await page.waitForSelector("[data-minimize-flight]", {
    state: "detached",
    timeout: 2000,
  });
  await page.waitForSelector(`[data-floating-pill="${pillKey}"]`);
  await page.screenshot({ path: `/tmp/${shotName}-landed.png` });

  const animating = t0 !== null && t1 !== null && t0 !== t1;
  console.log(
    `${pillKey}: ghostStart=${t0} ghostMid=${t1} animating=${animating}`,
  );

  // Restore brings the panel back.
  await page.click(`[data-floating-pill="${pillKey}"]`);
  await page.waitForSelector(`[data-floating-pill="${pillKey}"]`, {
    state: "detached",
    timeout: 2000,
  });
  await page.waitForTimeout(200);
  console.log(`${pillKey}: restored, pill gone`);
  return animating;
}

const floatOk = await minimizeAndVerify(
  "[data-floating-zone]",
  "float",
  "float",
);
const dockOk = await minimizeAndVerify(
  '[data-context-zone="right"]',
  "right",
  "dock",
);

// Rapid double minimize/restore stability: no lingering ghosts.
for (let i = 0; i < 3; i++) {
  await page.click('[data-floating-zone] [aria-label="Minimize panel"]');
  await page.waitForTimeout(60);
  await page.click('[data-floating-pill="float"]').catch(() => {});
  await page.waitForTimeout(60);
}
await page.waitForTimeout(400);
const lingering = await page.$$("[data-minimize-flight]");
console.log(`lingering ghosts after rapid cycle: ${lingering.length}`);

console.log(`console errors: ${errors.length}`);
errors.slice(0, 5).forEach((e) => console.log("  ERR:", e));
console.log(
  `RESULT: floatAnimating=${floatOk} dockAnimating=${dockOk} lingering=${lingering.length} errors=${errors.length}`,
);

await browser.close();