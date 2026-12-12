import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { setTimeout as sleep } from "node:timers/promises";

const baseUrl = "http://127.0.0.1:4173";
const server = spawn("npm", ["run", "preview", "--", "--host", "127.0.0.1", "--port", "4173", "--strictPort"], {
  stdio: ["ignore", "pipe", "pipe"],
});
let serverOutput = "";
server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

async function waitForServer() {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error("Vite preview exited early:\n" + serverOutput);
    try {
      const response = await fetch(baseUrl);
      if (response.ok) return;
    } catch {}
    await sleep(1000);
  }
  throw new Error("Timed out waiting for Vite preview:\n" + serverOutput);
}

async function waitForApp(page) {
  await page.waitForFunction(
    () => document.querySelector(".detail h2")?.textContent?.includes("Bukhari 1"),
    null,
    { timeout: 180_000 },
  );
}

async function collectPageMetrics(page, label, elapsedMs) {
  return page.evaluate(({ label, elapsedMs }) => {
    const stats = document.querySelector(".stats")?.innerText ?? "";
    const match = stats.match(/diag path=(\w+) seeded=(\w+) seedDownloaded=(\w+) ms=(\d+)/);
    const resources = performance.getEntriesByType("resource");
    const seedResources = resources.filter((entry) => entry.name.includes("seed.json"));
    return {
      visit: label,
      appReadyMs: Math.round(elapsedMs),
      engine: match ? match[1] : "unknown",
      seeded: match ? match[2] === "true" : null,
      seedDownloaded: match ? match[3] === "true" : null,
      engineInitMs: match ? Number(match[4]) : null,
      seedTransferBytes: seedResources.reduce((sum, entry) => sum + (entry.transferSize || 0), 0),
      seedEncodedBytes: seedResources.reduce((sum, entry) => sum + (entry.encodedBodySize || 0), 0),
      pageResourceTransferBytes: resources.reduce((sum, entry) => sum + (entry.transferSize || 0), 0),
      resourceCount: resources.length,
      jsHeapUsedBytes: performance.memory?.usedJSHeapSize ?? null,
    };
  }, { label, elapsedMs });
}

async function main() {
  const seedPath = new URL("../data/seed.json", import.meta.url);
  const seedBuffer = await readFile(seedPath);
  const seed = JSON.parse(seedBuffer.toString("utf8"));
  const seedStats = await stat(seedPath);
  const chainCount = seed.hadiths.reduce((sum, hadith) => sum + (hadith.chains?.length ?? 0), 0);
  const narratorIds = new Set();
  for (const hadith of seed.hadiths) {
    for (const chain of hadith.chains ?? []) {
      for (const id of chain) narratorIds.add(id);
    }
  }

  await waitForServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });

  const visits = [];
  const interaction = {};

  try {
    for (const [index, label] of ["cold", "warm"].entries()) {
      const started = performance.now();
      await page.goto(baseUrl + "/?diag=1&benchmark=" + label, { waitUntil: "domcontentloaded" });
      await waitForApp(page);
      const elapsed = performance.now() - started;
      const metrics = await collectPageMetrics(page, label, elapsed);
      metrics.storageEstimate = await page.evaluate(async () => {
        const estimate = await navigator.storage?.estimate?.();
        return estimate ? { usageBytes: estimate.usage ?? null, quotaBytes: estimate.quota ?? null } : null;
      });
      visits.push(metrics);

      if (index === 0) {
        const checkStarted = performance.now();
        await page.locator(".actions button.primary").first().click();
        await page.waitForSelector(".report", { timeout: 60_000 });
        interaction.chainVerificationMs = Math.round(performance.now() - checkStarted);

        const narrator = page.locator(".chain button.narrator").first();
        if (await narrator.count()) {
          const narratorStarted = performance.now();
          await narrator.click();
          await page.waitForFunction(
            () => (document.querySelector(".narrator-panel")?.textContent?.trim().length ?? 0) > 0,
            null,
            { timeout: 30_000 },
          );
          interaction.narratorSelectionMs = Math.round(performance.now() - narratorStarted);
        }

        const routesButton = page.locator(".explore-routes button.primary");
        if (await routesButton.count()) {
          const routesStarted = performance.now();
          await routesButton.click();
          await page.waitForSelector('[data-layout-ready="true"]', { timeout: 90_000 });
          interaction.routesMapReadyMs = Math.round(performance.now() - routesStarted);
        }
      }
    }
  } finally {
    await browser.close();
    server.kill("SIGTERM");
  }

  const report = {
    generatedAt: new Date().toISOString(),
    commit: process.env.GITHUB_SHA ?? "local",
    browser: "Chromium",
    dataset: {
      hadiths: seed.hadiths.length,
      narrators: seed.narrators.length,
      uniqueNarratorsInChains: narratorIds.size,
      chains: chainCount,
      seedBytes: seedStats.size,
      seedGzipBytes: gzipSync(seedBuffer).byteLength,
    },
    visits,
    interaction,
    notes: [
      "Cold and warm visits use the same browser context and origin; Chromium HTTP cache is disabled.",
      "Warm visit measures OPFS persistence after the first visit in this run.",
      "Storage estimate is origin-wide browser storage, not an isolated OPFS measurement.",
      "Page resource transfer excludes worker-target resources; seed transfer is measured separately.",
      "Timings are CI-runner measurements and should be compared on the same runner/browser setup.",
    ],
  };

  await writeFile("benchmark-results.json", JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error);
  server.kill("SIGTERM");
  process.exitCode = 1;
});
