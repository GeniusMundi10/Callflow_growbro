import { defineConfig } from "@playwright/test";

// Browser checks against the dev harness (dev-shell.html: stub user, softphone and data). Reuses a running `npm run dev`.
// PW_PORT: use another port when 5173 belongs to another checkout; then a fresh server is always started from this one.
const port = process.env.PW_PORT ?? "5173";
export default defineConfig({
  testDir: "e2e",
  // The dev server compiles each page the first time it is opened, which takes a while with several browsers at once.
  timeout: 90_000,
  expect: { timeout: 20_000 },
  // PW_CHROMIUM points at an already-downloaded Chrome when the pinned browser build is not installed.
  use: { baseURL: `http://localhost:${port}`, launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {} },
  webServer: { command: `npm run dev -- --port ${port} --strictPort`, url: `http://localhost:${port}/dev-shell.html`, reuseExistingServer: !process.env.PW_PORT },
});
