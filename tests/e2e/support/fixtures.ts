import { test as base, expect } from "@playwright/test";
import { TestDaemon } from "./daemon";

export interface KivoOptions {
  /** The mock engine's speed for this test. 1 is real speed. */
  delayScale: number;
}

export interface KivoFixtures {
  /** A daemon started for this test, with an empty data folder. */
  daemon: TestDaemon;
}

/** Playwright's `test` with a fresh daemon for each test. */
export const test = base.extend<KivoOptions & KivoFixtures>({
  delayScale: [0.5, { option: true }],
  daemon: async ({ delayScale }, use, testInfo) => {
    const daemon = new TestDaemon({ delayScale });
    await daemon.start();
    try {
      await use(daemon);
    } finally {
      if (testInfo.status !== testInfo.expectedStatus) {
        await testInfo.attach("daemon-log", { body: daemon.log, contentType: "text/plain" });
      }
      await daemon.dispose();
    }
  },
});

export { expect };
