import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  test: {
    // Playwright specs under tests/visual run via `npm run test:visual`,
    // not vitest.
    exclude: ["**/node_modules/**", "tests/visual/**"],
  },
});
