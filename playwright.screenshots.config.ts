import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/screenshots",
  workers: 1,
  timeout: 30_000,
  use: {
    ...devices["Desktop Chrome"],
    channel: process.env.PW_EDGE ? "msedge" : undefined,
    viewport: { width: 1440, height: 1050 }
  }
});
