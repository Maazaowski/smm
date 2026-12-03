import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Smoke + visual check for a single essay page.
 *
 * Point it at another post with PW_POST_SLUG=<slug>, and at production with
 * PW_BASE_URL=https://www.maazaowski.com (see playwright.config.ts). Screenshots land in
 * e2e/screenshots/<slug>-<project>-<theme>.png so you can eyeball the page at
 * desktop and phone widths in both themes without opening a browser.
 */
const SLUG =
  process.env.PW_POST_SLUG ?? "the-weekend-the-internet-thought-encryption-was-dead";
const POST_PATH = `/blog/${SLUG}`;
const SHOTS = path.join(__dirname, "screenshots");

function watchForErrors(page: Page) {
  const consoleErrors: string[] = [];
  const failedResponses: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
  page.on("response", (res) => {
    // Only our own origin: third-party analytics and giscus are not ours to fix.
    const sameOrigin = new URL(res.url()).host === new URL(page.url() || res.url()).host;
    if (sameOrigin && res.status() >= 400) failedResponses.push(`${res.status()} ${res.url()}`);
  });
  return { consoleErrors, failedResponses };
}

/**
 * Figures use loading="lazy", so a full-page capture taken from the top would
 * show them as empty boxes. Walk the page one viewport at a time, wait for
 * every image to finish, then return to the top.
 */
async function settleLazyImages(page: Page) {
  await page.evaluate(async () => {
    const step = window.innerHeight;
    for (let y = 0; y < document.body.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
    }
  });
  await page.waitForFunction(() =>
    Array.from(document.images).every((img) => img.complete),
  );
  await page.evaluate(() => window.scrollTo(0, 0));
}

test.describe(`essay: ${SLUG}`, () => {
  test("head metadata and social card", async ({ page, request }) => {
    await page.goto(POST_PATH);

    await expect(page).toHaveTitle(/· Maaz$/);
    const description = page.locator('meta[name="description"]');
    await expect(description).toHaveAttribute("content", /.{40,}/);

    const ogTitle = await page.locator('meta[property="og:title"]').getAttribute("content");
    expect(ogTitle, "og:title should be set").toBeTruthy();

    const ogImage = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect(ogImage, "og:image should be set").toBeTruthy();
    // Regression guard for the LinkedIn card bug: spaces must be %20, never "+".
    expect(new URL(ogImage!).search).not.toContain("+");

    const card = await request.get(ogImage!);
    expect(card.status(), `og:image ${ogImage}`).toBe(200);
    expect(card.headers()["content-type"]).toMatch(/^image\//);
    await fs.mkdir(SHOTS, { recursive: true });
    await fs.writeFile(path.join(SHOTS, `${SLUG}-og-card.png`), await card.body());
  });

  test("renders the essay without errors", async ({ page }) => {
    const { consoleErrors, failedResponses } = watchForErrors(page);
    await page.goto(POST_PATH, { waitUntil: "networkidle" });

    const article = page.locator("article");
    await expect(article).toBeVisible();
    await expect(article.getByRole("heading", { level: 1 })).toContainText(/\S/);
    await expect(article.getByRole("link", { name: /essays/i }).first()).toBeVisible();

    // Body landmarks that every essay should have.
    expect(await article.getByRole("heading", { level: 2 }).count()).toBeGreaterThan(1);
    const sources = article.getByRole("heading", { level: 2, name: /sources/i });
    if (await sources.count()) {
      const links = article.locator("h2:has-text('Sources') ~ * a[href^='http']");
      expect(await links.count()).toBeGreaterThan(0);
    }

    // Markdown tables render as real tables, not raw pipes.
    const table = article.locator("table");
    if (await table.count()) {
      await expect(table.first()).toBeVisible();
      expect(await table.first().locator("tbody tr").count()).toBeGreaterThan(1);
    }
    await expect(article).not.toContainText("|---");

    // Every figure must load (not just exist). Lazy images need a scroll first.
    await settleLazyImages(page);
    const brokenImages = await article.locator("img").evaluateAll((imgs) =>
      (imgs as HTMLImageElement[])
        .filter((img) => !img.complete || img.naturalWidth === 0)
        .map((img) => img.currentSrc || img.src),
    );
    expect(brokenImages, "images that did not load").toEqual([]);

    // Mermaid blocks should be rendered to SVG, not left as code.
    expect(await article.locator("code.language-mermaid, pre:has-text('graph TD')").count()).toBe(0);

    // End-of-essay furniture.
    await expect(page.getByText(/react/i).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /subscribe/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /copy link/i })).toBeVisible();

    expect(failedResponses, "same-origin requests that failed").toEqual([]);
    expect(consoleErrors, "console errors").toEqual([]);
  });

  test("full-page screenshots in both themes", async ({ page }, testInfo) => {
    await fs.mkdir(SHOTS, { recursive: true });
    await page.goto(POST_PATH, { waitUntil: "networkidle" });
    await settleLazyImages(page);
    await page.waitForTimeout(300);

    const shot = (theme: string) =>
      page.screenshot({
        path: path.join(SHOTS, `${SLUG}-${testInfo.project.name}-${theme}.png`),
        fullPage: true,
        animations: "disabled",
      });

    await shot("dark");

    const toggle = page.getByRole("button", { name: /switch to light mode/i });
    if (await toggle.count()) {
      await toggle.first().click();
      await expect(page.locator("html")).not.toHaveClass(/dark/);
      await page.waitForTimeout(300);
      await shot("light");
    } else {
      testInfo.annotations.push({ type: "note", description: "no theme toggle found; dark only" });
    }
  });
});
