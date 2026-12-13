import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { configFromEnv } from "./config";

test("KIVOBOT_WEB_DIR moves the web app from the repository only", () => {
  const env = { KIVOBOT_WEB_DIR: "/tmp/other-web" };
  const usual = configFromEnv({}).webDir;
  expect(usual).toBe(resolve(import.meta.dir, "..", "..", "web", "dist"));
  expect(configFromEnv(env).webDir).toBe("/tmp/other-web");
  expect(configFromEnv(env, false).webDir).toBe("/tmp/other-web");
  // The compiled daemon keeps its own web app, with or without KIVOBOT_DEV.
  expect(configFromEnv(env, true).webDir).toBe(usual);
  expect(configFromEnv({ ...env, KIVOBOT_DEV: "1" }, true).webDir).toBe(usual);
});
