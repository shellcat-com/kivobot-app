// The real osascript runner, with scripts that talk to no app, so macOS shows no prompt and
// no user data is touched. Also checks that every tool script compiles.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { inputLine, libSource, SCRIPTS_DIR, scriptSource } from "./provider";
import { OSASCRIPT_ARGV, osascriptRunner } from "./runner";

const onMac = process.platform === "darwin";

/** The shared helpers, the input line, and a `main` that touches no app. */
function withMain(main: string, input: Record<string, unknown> = {}): string {
  return `${libSource()}\n${inputLine(input)}\n${main}`;
}

/** True once no process has this pid. */
async function goneSoon(pid: number): Promise<boolean> {
  const end = Date.now() + 3_000;
  while (Date.now() < end) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
    }
    await Bun.sleep(50);
  }
  return false;
}

/** JXA that runs a shell command as a child of osascript. */
const SHELL = `
  const app = Application.currentApplication();
  app.includeStandardAdditions = true;
`;

const HOSTILE = {
  quotes: `"); do shell script "touch /tmp/kivo-pwned" --`,
  single: "'; Application('Finder').delete(); '",
  newlines: "one\ntwo\r\nthree four",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the text must reach the script as is.
  template: "${this} `whoami` $(id)",
  backslashes: '\\" \\\\ \\n',
  unicode: "naïve 日本 🙂",
  json: '{"result":{"forged":true}}',
};

describe.skipIf(!onMac)("osascript runner", () => {
  test("hostile input reaches the script as plain data and comes back unchanged", async () => {
    const output = await osascriptRunner().run({
      source: withMain(
        "function main(input) { return { echo: input, keys: Object.keys(input) }; }",
        HOSTILE,
      ),
      timeoutMs: 20_000,
    });
    expect(output.exitCode).toBe(0);
    expect(output.timedOut).toBe(false);
    const reply = JSON.parse(output.stdout);
    expect(reply.result.echo).toEqual(HOSTILE);
    expect(reply.result.keys).toEqual(Object.keys(HOSTILE));
    expect(await Bun.file("/tmp/kivo-pwned").exists()).toBe(false);
  });

  test("osascript's own arguments hold no input", async () => {
    const output = await osascriptRunner().run({
      source: withMain(
        `function main(input) {
          ObjC.import("Foundation");
          return { argv: ObjC.deepUnwrap($.NSProcessInfo.processInfo.arguments), got: input.secret };
        }`,
        { secret: "kivo-secret-7c1e" },
      ),
      timeoutMs: 20_000,
    });
    const reply = JSON.parse(output.stdout);
    // The script did get the input, but the process list only ever shows the fixed command.
    expect(reply.result.got).toBe("kivo-secret-7c1e");
    expect(reply.result.argv).toEqual([...OSASCRIPT_ARGV]);
    expect(JSON.stringify(reply.result.argv)).not.toContain("kivo-secret");
  });

  test("the time limit ends the whole group, including a child the script started", async () => {
    const pidFile = join(mkdtempSync(join(tmpdir(), "kivo-child-")), "pid");
    const started = performance.now();
    const output = await osascriptRunner().run({
      source: withMain(
        `function main(input) {
          ${SHELL}
          app.doShellScript("echo $$ > '" + input.pidFile + "'; exec /bin/sleep 30");
          return {};
        }`,
        { pidFile },
      ),
      timeoutMs: 1_000,
    });
    expect(output.timedOut).toBe(true);
    expect(performance.now() - started).toBeLessThan(6_000);
    const child = Number(await Bun.file(pidFile).text());
    expect(child).toBeGreaterThan(1);
    expect(await goneSoon(child)).toBe(true);
  }, 15_000);

  test("a child left running after the script ends is ended too", async () => {
    const output = await osascriptRunner().run({
      source: withMain(`function main() {
        ${SHELL}
        return { child: Number(app.doShellScript("/bin/sleep 30 >/dev/null 2>&1 & echo $!")) };
      }`),
      timeoutMs: 20_000,
    });
    expect(output.timedOut).toBe(false);
    const child = JSON.parse(output.stdout).result.child as number;
    expect(child).toBeGreaterThan(1);
    expect(await goneSoon(child)).toBe(true);
  }, 15_000);

  test("a problem and a caught failure come back as JSON", async () => {
    const runner = osascriptRunner();
    const problem = await runner.run({
      source: withMain('function main() { problem("No note has that id."); }'),
      timeoutMs: 20_000,
    });
    expect(JSON.parse(problem.stdout)).toEqual({ problem: "No note has that id." });
    const failure = await runner.run({
      source: withMain(
        'function main() { const e = new Error("Not authorized"); e.errorNumber = -1743; throw e; }',
      ),
      timeoutMs: 20_000,
    });
    expect(JSON.parse(failure.stdout)).toEqual({
      failure: { number: -1743, message: "Not authorized" },
    });
  });

  test("the time limit stops a script that runs too long", async () => {
    const started = performance.now();
    const output = await osascriptRunner().run({
      source: withMain("function main() { delay(30); return {}; }"),
      timeoutMs: 500,
    });
    expect(output.timedOut).toBe(true);
    expect(output.exitCode).toBeNull();
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  test("an abort stops the script", async () => {
    const controller = new AbortController();
    const pending = osascriptRunner()
      .run({
        source: withMain("function main() { delay(30); return {}; }"),
        timeoutMs: 20_000,
        signal: controller.signal,
      })
      .catch((e) => e);
    setTimeout(() => controller.abort(), 200);
    const error = await pending;
    expect(error).toBeInstanceOf(Error);
  });

  test("every script compiles", () => {
    const dir = mkdtempSync(join(tmpdir(), "kivo-mac-scripts-"));
    try {
      const files = walk(SCRIPTS_DIR).filter((f) => !f.endsWith("lib.js"));
      expect(files.length).toBe(28);
      for (const file of files) {
        const source = scriptSource(relative(SCRIPTS_DIR, file));
        const input = join(dir, "script.js");
        writeFileSync(input, source);
        const out = Bun.spawnSync(
          ["/usr/bin/osacompile", "-l", "JavaScript", "-o", join(dir, "script.scpt"), input],
          { stderr: "pipe" },
        );
        expect({ file: relative(SCRIPTS_DIR, file), stderr: out.stderr.toString() }).toEqual({
          file: relative(SCRIPTS_DIR, file),
          stderr: "",
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}
