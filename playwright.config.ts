import { defineConfig } from "@playwright/test";

// Browser checks against the dev harness (dev-shell.html: stub user, softphone and data). Reuses a running `npm run dev`.
export default defineConfig({
  testDir: "e2e",
  // PW_CHROMIUM points at an already-downloaded Chrome when the pinned browser build is not installed.
  use: { baseURL: "http://localhost:5173", launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {} },
  webServer: { command: "npm run dev -- --port 5173", url: "http://localhost:5173", reuseExistingServer: true },
});
