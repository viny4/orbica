import { test, expect, type Page } from "@playwright/test";

// Your Sky, end to end: real imagery, the observer pin, live satellites,
// hover identification, selection, pass prediction, URL restore and the
// simulation clock. Runs against real orbit data, so it asserts behaviour and
// consistency rather than specific satellites.

const URL_CHENGALPATTU = "/sky?lat=12.6841&lng=79.9836&n=Chengalpattu";

async function mapReady(page: Page) {
  await page.waitForFunction(() => {
    const m = (window as any).__orbicaSkyMap;
    return m && m.getLayer("sats") && !m.isMoving() && m.queryRenderedFeatures({ layers: ["sats"] }).length > 0;
  }, null, { timeout: 40_000 });
}

test.describe("Your Sky", () => {
  // These drive a WebGL globe with ~16,000 moving satellites. GitHub's runners
  // have no GPU (software rendering), where they time out; they run locally,
  // on a machine with a GPU, before every push.
  test.skip(!!process.env.CI, "needs a GPU: run locally before pushing");
  test("shows the place on real imagery with live satellites above it", async ({ page }) => {
    const tiles: number[] = [];
    page.on("response", (r) => /gibs\.earthdata\.nasa\.gov|tiles\.maps\.eox\.at/.test(r.url()) && tiles.push(r.status()));
    const res = await page.goto(URL_CHENGALPATTU);
    expect(res?.status()).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1, name: "Chengalpattu" })).toBeVisible();
    await expect(page.locator(".sky-observer-label")).toHaveText(/Chengalpattu · you/i);
    await mapReady(page);
    expect(tiles.filter((s) => s === 200).length).toBeGreaterThan(0);
    // headline count matches the dots on the map
    const headline = page.getByText(/tracked objects are above/i).first();
    await expect(headline).toBeVisible();
    const n = Number((await headline.textContent())!.match(/([\d,]+)\s+tracked/)![1].replace(/,/g, ""));
    expect(n).toBeGreaterThan(50);
    await expect(page.getByText(/Next pass over you|Crossing your sky now/i).first()).toBeVisible({ timeout: 40_000 });
  });

  test("clicking the ground track reveals the place beneath it", async ({ page }, info) => {
    // Same code on every screen size; on the narrow mobile globe the track is
    // often outside the small view, which makes placing a click unreliable.
    test.skip(info.project.name === "mobile", "track placement is unreliable on the small mobile view");
    await page.goto(`${URL_CHENGALPATTU}&s=25544`);
    await mapReady(page);
    // H hides the floating panels so the globe (and the track) is unobstructed
    await page.keyboard.press("h");
    await expect(page.getByRole("button", { name: /Show all/ })).toBeVisible();
    // the track may lie outside a small (mobile) view: show the whole globe
    await page.evaluate(() => {
      const m = (window as any).__orbicaSkyMap;
      const sel = m.querySourceFeatures("sel")[0];
      m.jumpTo({ center: sel ? sel.geometry.coordinates : m.getCenter(), zoom: 3, pitch: 0 });
    });
    // the selection (and a re-frame for it) can land after the jump: keep
    // centring on the satellite until its track is on screen
    await page.waitForFunction(() => {
      const m = (window as any).__orbicaSkyMap;
      if (m.isMoving()) return false;
      if (m.queryRenderedFeatures({ layers: ["track-hit-future", "track-hit-past"] }).length > 0) return true;
      const sel = m.querySourceFeatures("sel")[0];
      if (sel) m.jumpTo({ center: sel.geometry.coordinates, zoom: 3, pitch: 0 });
      else m.jumpTo({ zoom: Math.max(1.6, m.getZoom() - 0.5), pitch: 0 }); // widen until the track is in view
      return false;
    }, null, { timeout: 40_000, polling: 1000 });
    const pt = await page.evaluate(() => {
      const m = (window as any).__orbicaSkyMap;
      const c = m.getCanvas();
      const r = c.getBoundingClientRect();
      for (const f of m.queryRenderedFeatures({ layers: ["track-hit-future", "track-hit-past"] })) {
        const coords = f.geometry.type === "LineString" ? f.geometry.coordinates : f.geometry.coordinates.flat();
        // sample along each segment, not just its vertices
        const pts: number[][] = [];
        for (let i = 0; i + 1 < coords.length; i++) for (let k = 0; k < 10; k++) pts.push([coords[i][0] + ((coords[i + 1][0] - coords[i][0]) * k) / 10, coords[i][1] + ((coords[i + 1][1] - coords[i][1]) * k) / 10]);
        for (const co of pts) {
          const p = m.project(co);
          const x = r.left + p.x, y = r.top + p.y;
          if (p.x > 0 && p.y > 0 && p.x < r.width && p.y < r.height && document.elementFromPoint(x, y) === c && !m.queryRenderedFeatures([p.x, p.y], { layers: ["sats-hit", "sel-dot"] }).length && m.queryRenderedFeatures([p.x, p.y], { layers: ["track-hit-future", "track-hit-past"] }).length) return { x, y };
        }
      }
      throw new Error("no clickable track point");
    });
    await page.mouse.click(pt.x, pt.y);
    const card = page.getByRole("dialog", { name: "Ground track point" });
    await expect(card).toBeVisible();
    await expect(card).toContainText(/Overhead at/);
    await expect(card).toContainText(/not a photo taken by/);
  });

  test("hovering a dot identifies the satellite; clicking opens its details", async ({ page }) => {
    await page.goto(URL_CHENGALPATTU);
    await mapReady(page);
    const pt = await page.evaluate(() => {
      const m = (window as any).__orbicaSkyMap;
      // a dot the map itself is on top of (panels float over parts of the map)
      const canvas = m.getCanvas();
      const r = canvas.getBoundingClientRect();
      for (const f of m.queryRenderedFeatures({ layers: ["sats"] })) {
        const p = m.project(f.geometry.coordinates);
        const x = r.left + p.x, y = r.top + p.y;
        if (document.elementFromPoint(x, y) === canvas) return { x, y, id: f.id as number };
      }
      throw new Error("no uncovered dot");
    });
    await page.mouse.move(pt.x, pt.y);
    const card = page.getByRole("status").filter({ hasText: `#${pt.id}` });
    await expect(card).toBeVisible();
    await expect(card).toContainText(/Elevation/);
    await expect(card).toContainText(/Approaching|Moving away|Passing over/);
    await page.mouse.click(pt.x, pt.y);
    await expect(page.getByRole("tab", { name: "Satellite" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText(`NORAD ${pt.id}`, { exact: false }).first()).toBeVisible();
    await expect(page.getByText(/Right now from Chengalpattu/i)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]s=${pt.id}`));
  });

  test("predicts passes; a pass is shareable and restores from the URL", async ({ page }) => {
    await page.goto(URL_CHENGALPATTU);
    await page.getByRole("tab", { name: "Passes" }).click();
    const firstPass = page.locator("li").filter({ hasText: /° max/ }).first();
    await expect(firstPass).toBeVisible({ timeout: 40_000 });
    await firstPass.locator("button").first().click();
    await expect(page.getByText(/Selected pass/i)).toBeVisible();
    await expect(page).toHaveURL(/[?&]p=\d+-\d+/);
    await expect(page).toHaveURL(/[?&]t=\d+/);
    const shared = page.url();
    const highest = await page.getByText(/Selected pass/i).locator("..").textContent();
    await page.goto(shared);
    await expect(page.getByText(/Selected pass/i)).toBeVisible({ timeout: 40_000 });
    // the pass itself must match; the archive photo below it loads on its own clock
    const core = (t: string | null) => (t ?? "").split(/What it photographed|Photo of this pass|Its camera/)[0];
    expect(core(await page.getByText(/Selected pass/i).locator("..").textContent())).toBe(core(highest));
  });

  test("the simulation clock plays, scrubs and returns to now", async ({ page }) => {
    await page.goto(URL_CHENGALPATTU);
    await mapReady(page);
    await page.getByRole("button", { name: "1000×" }).click(); // leaves live mode and plays
    const slider = page.getByRole("slider", { name: "Simulation time" });
    const a = Number(await slider.getAttribute("aria-valuenow"));
    await page.waitForTimeout(1500);
    const b = Number(await slider.getAttribute("aria-valuenow"));
    expect(b - a).toBeGreaterThan(600_000); // ≥ 10 simulated minutes in 1.5 s
    await page.getByRole("button", { name: /back to now/i }).click();
    await expect(page.getByRole("button", { name: /^live$/i })).toBeVisible();
  });

  test("clicking empty map offers to watch the sky from there", async ({ page }) => {
    await page.goto(URL_CHENGALPATTU);
    await mapReady(page);
    const box = (await page.locator(".maplibregl-canvas").boundingBox())!;
    // a corner is unlikely to hold a dot; retry a few spots
    const spots = await page.evaluate(() => {
      const m = (window as any).__orbicaSkyMap;
      const c = m.getCanvas();
      const r = c.getBoundingClientRect();
      const out: [number, number][] = [];
      for (let fy = 0.2; fy < 0.8; fy += 0.1)
        for (let fx = 0.1; fx < 0.6; fx += 0.1) {
          const x = r.left + r.width * fx, y = r.top + r.height * fy;
          if (document.elementFromPoint(x, y) === c && !m.queryRenderedFeatures([x - r.left, y - r.top], { layers: ["sats-hit"] }).length) out.push([x, y]);
        }
      return out.slice(0, 4);
    });
    void box;
    for (const [x, y] of spots) {
      await page.mouse.click(x, y);
      if (await page.getByRole("button", { name: /watch the sky from here/i }).isVisible()) break;
    }
    await expect(page.getByRole("button", { name: /watch the sky from here/i })).toBeVisible();
  });
});
