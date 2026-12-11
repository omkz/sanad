import { defineConfig } from "@playwright/test";

// Visual regression for the Routes Map modal. Serves the production
// build so screenshots match what judges see. Baselines live beside
// the spec in tests/visual/.
export default defineConfig({
  testDir: "tests/visual",
  timeout: 120_000,
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.01 },
  },
  use: {
    baseURL: "http://127.0.0.1:4173",
  },
  webServer: {
    command: "npm run build && npx vite preview --port 4173 --strictPort --host 127.0.0.1",
    url: "http://127.0.0.1:4173",
    timeout: 300_000,
    reuseExistingServer: false,
  },
  projects: [
    {
      name: "desktop",
      use: { viewport: { width: 1600, height: 1000 } },
    },
    {
      name: "mobile",
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
      },
    },
  ],
});
