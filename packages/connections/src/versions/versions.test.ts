import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { BUILD_CATALOG } from "../catalog";
import {
  npmPackageOf,
  type PackageNameReader,
  SELF_UPDATE_ARGS,
  UPDATE_INFO,
  type UpdateInfo,
  updateArgvFor,
  updateCommandFor,
  updateMethodFor,
} from ".";

// T51: the update command as an argument list, by install method. The method counts only
// when the installed files name the same package as the table.

const npmPath = (pkg: string) => `/opt/homebrew/lib/node_modules/${pkg}/bin/cli.js`;
const cellar = (name: string) => `/opt/homebrew/Cellar/${name}/1.0.0/bin/tool`;
const cask = (name: string) => `/opt/homebrew/Caskroom/${name}/1.0.0/tool`;
const uv = (name: string) => `/Users/dev/.local/share/uv/tools/${name}/bin/tool`;
const pipx = (name: string) => `/Users/dev/.local/pipx/venvs/${name}/bin/tool`;
const OTHER = "/Users/dev/.local/bin/tool";

/** A package.json reader over a fixed list: the file's path to its `name`. */
const reader =
  (names: Record<string, string>): PackageNameReader =>
  (file) =>
    names[file] ?? null;

/** Every package.json says the name of the folder it is in, as npm writes it. */
const honest: PackageNameReader = (file) => {
  const parts = file.split("/");
  const at = parts.indexOf("node_modules");
  const first = parts[at + 1] ?? "";
  return first.startsWith("@") ? `${first}/${parts[at + 2]}` : first;
};

describe("updateArgvFor", () => {
  test("each install method gives its own argument list", () => {
    const codex = npmPath("@openai/codex");
    expect(updateArgvFor("codex", codex, codex, honest)).toEqual([
      "npm",
      "install",
      "-g",
      "@openai/codex@latest",
    ]);
    expect(updateMethodFor("codex", codex, honest)).toBe("npm");
    expect(updateArgvFor("gemini", cellar("gemini-cli"))).toEqual([
      "brew",
      "upgrade",
      "gemini-cli",
    ]);
    expect(updateMethodFor("gemini", cellar("gemini-cli"))).toBe("brew");
    expect(updateArgvFor("codex", cask("codex"))).toEqual(["brew", "upgrade", "--cask", "codex"]);
    expect(updateMethodFor("codex", cask("codex"))).toBe("brew_cask");
    // No catalog program lists a PyPI package today, so uv and pipx are shown with one.
    const table = UPDATE_INFO as Record<string, UpdateInfo>;
    const saved = table.hermes as UpdateInfo;
    try {
      table.hermes = { ...saved, pypi: "hermes-agent" };
      expect(updateArgvFor("hermes", uv("hermes-agent"))).toEqual([
        "uv",
        "tool",
        "upgrade",
        "hermes-agent",
      ]);
      expect(updateMethodFor("hermes", uv("hermes-agent"))).toBe("uv");
      expect(updateArgvFor("hermes", pipx("hermes-agent"))).toEqual([
        "pipx",
        "upgrade",
        "hermes-agent",
      ]);
      expect(updateMethodFor("hermes", pipx("hermes-agent"))).toBe("pipx");
      expect(updateMethodFor("hermes", uv("other-tool"))).toBe("none");
      expect(updateMethodFor("hermes", pipx("other-tool"))).toBe("none");
    } finally {
      table.hermes = saved;
    }
    expect(updateArgvFor("claude", OTHER)).toEqual([OTHER, "update"]);
    expect(updateMethodFor("claude", OTHER)).toBe("self");
    // A program with neither a package manager match nor its own updater has no command.
    expect(updateArgvFor("codex", OTHER)).toBeNull();
    expect(updateMethodFor("codex", OTHER)).toBe("none");
    expect(updateArgvFor("nothing", codex, codex, honest)).toBeNull();
    expect(updateMethodFor("nothing", codex, honest)).toBe("none");
  });

  test("every catalog program, installed each way", () => {
    for (const entry of BUILD_CATALOG) {
      const info = UPDATE_INFO[entry.id];
      expect(info).toBeDefined();
      if (!info) continue;
      const paths = [
        npmPath(info.npm ?? "pkg"),
        cellar(info.brew ?? "tool"),
        cask(info.brew ?? "tool"),
        uv(info.pypi ?? "tool"),
        pipx(info.pypi ?? "tool"),
        OTHER,
      ];
      for (const path of paths) {
        const argv = updateArgvFor(entry.id, path, "/usr/local/bin/x", honest);
        const method = updateMethodFor(entry.id, path, honest);
        if (argv === null) {
          expect(method).toBe("none");
          continue;
        }
        // Never a shell, never sudo, one word per element.
        expect(["sh", "bash", "zsh", "sudo", "su", "doas"]).not.toContain(argv[0]);
        for (const word of argv) expect(word.length).toBeGreaterThan(0);
        if (method === "self") {
          expect(argv[0]).toBe("/usr/local/bin/x");
          expect(argv.slice(1)).toEqual([...(SELF_UPDATE_ARGS[entry.id] ?? [])]);
        } else {
          expect(argv[0]).toBe(method === "brew_cask" ? "brew" : method);
        }
        // The text shown to the user is the same command, written out.
        const shown = updateCommandFor(entry.id, path, honest);
        if (method !== "self") expect(shown).toBe(argv.join(" "));
      }
    }
  });

  test("the own-updater words match the commands T40 shows", () => {
    for (const [id, info] of Object.entries(UPDATE_INFO)) {
      if (info.selfUpdate === null) {
        expect(SELF_UPDATE_ARGS[id]).toBeUndefined();
        continue;
      }
      expect([...(SELF_UPDATE_ARGS[id] ?? [])]).toEqual(info.selfUpdate.split(" ").slice(1));
    }
  });

  test("a path with spaces or a semicolon stays one argument", () => {
    const odd = "/Users/dev/My Tools; rm -rf ~/claude";
    const argv = updateArgvFor("claude", odd);
    expect(argv).toEqual([odd, "update"]);
    expect(argv).toHaveLength(2);
  });
});

describe("the installed package must be the one in the table", () => {
  test("npm: the package.json above the file names the package", () => {
    const root = "/opt/homebrew/lib/node_modules/@openai/codex";
    const file = `${root}/bin/codex.js`;
    const right = reader({ [`${root}/package.json`]: "@openai/codex" });
    expect(npmPackageOf(file, right)).toBe("@openai/codex");
    expect(updateMethodFor("codex", file, right)).toBe("npm");

    // The folder says codex, the package.json says something else.
    const renamed = reader({ [`${root}/package.json`]: "not-codex" });
    expect(npmPackageOf(file, renamed)).toBeNull();
    expect(updateMethodFor("codex", file, renamed)).toBe("none");
    expect(updateArgvFor("codex", file, file, renamed)).toBeNull();
    expect(updateCommandFor("codex", file, renamed)).toBeNull();

    // No package.json to read.
    expect(updateMethodFor("codex", file, reader({}))).toBe("none");
  });

  test("npm: a path that only has node_modules in it gets no Update button", () => {
    // A project folder a bot wrote: `node_modules` is in the path, the package is another one.
    const planted = "/Users/dev/bots/work/node_modules/evil/bin/claude";
    const names = reader({
      "/Users/dev/bots/work/node_modules/evil/package.json": "evil",
    });
    expect(updateMethodFor("claude", planted, names)).toBe("none");
    // It does not fall back to the program's own updater either: nothing says what the file is.
    expect(updateArgvFor("claude", planted, planted, names)).toBeNull();

    // The right package nested under another package is not the globally installed one.
    const nested = "/x/node_modules/evil/node_modules/@openai/codex/bin/codex.js";
    const both = reader({
      "/x/node_modules/evil/package.json": "evil",
      "/x/node_modules/evil/node_modules/@openai/codex/package.json": "@openai/codex",
    });
    expect(updateMethodFor("codex", nested, both)).toBe("none");
  });

  test("npm: the default reader reads the real package.json", () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-versions-"));
    try {
      const file = join(dir, "lib/node_modules/opencode-ai/bin/opencode");
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "");
      const manifest = join(dir, "lib/node_modules/opencode-ai/package.json");
      expect(updateMethodFor("opencode", file)).toBe("none");
      writeFileSync(manifest, JSON.stringify({ name: "opencode-ai", version: "1.19.5" }));
      expect(updateMethodFor("opencode", file)).toBe("npm");
      writeFileSync(manifest, JSON.stringify({ name: "@opencode/cli" }));
      expect(updateMethodFor("opencode", file)).toBe("none");
      writeFileSync(manifest, "not json");
      expect(updateMethodFor("opencode", file)).toBe("none");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("Homebrew: the Cellar or Caskroom folder is the table's name, of the right kind", () => {
    expect(updateMethodFor("goose", cellar("block-goose-cli"))).toBe("brew");
    // Plain `goose` in Homebrew is another program.
    expect(updateMethodFor("goose", cellar("goose"))).toBe("none");
    expect(updateArgvFor("goose", cellar("goose"))).toBeNull();
    expect(updateMethodFor("copilot", cask("copilot-cli"))).toBe("brew_cask");
    expect(updateMethodFor("copilot", cask("copilot"))).toBe("none");
    // Homebrew lists codex as a cask and gemini-cli as a formula, never the other way.
    expect(updateMethodFor("codex", cellar("codex"))).toBe("none");
    expect(updateMethodFor("gemini", cask("gemini-cli"))).toBe("none");
    // A program with no Homebrew name in the table.
    expect(updateMethodFor("grok", cellar("grok"))).toBe("none");
  });

  test("every Homebrew name in the table says whether it is a formula or a cask", () => {
    for (const info of Object.values(UPDATE_INFO)) {
      expect(info.brewKind === null).toBe(info.brew === null);
    }
  });
});
