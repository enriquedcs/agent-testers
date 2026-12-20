// Replays saved web paths with no model. Used by `at-web replay` and after each `save`;
// AT_TEST_DIR is the folder with the .spec.ts files, BASE_URL (optional) another copy of the site.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: process.env.AT_TEST_DIR ?? process.cwd(),
  testMatch: "**/*.spec.ts",
  timeout: 60_000,
  retries: 0,
  workers: process.env.CI ? 1 : undefined,
  outputDir: process.env.AT_RESULTS_DIR ?? "test-results",
  use: { trace: "off", screenshot: "only-on-failure", actionTimeout: 10_000 },
});
