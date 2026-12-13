import { describe, expect, test } from "bun:test";
import { PERMISSION_MODES } from "@kivobot/contracts";
import { isBypass } from "@kivobot/engine-kit";
import { buildOpenCodeConfig, permissionBlock } from "./config";
import { ForeignMcpCache, foreignServers, mcpCacheKey, parseMcpStatus } from "./mcp-check";
import {
  billingFor,
  defaultModelId,
  modelLabel,
  modelTags,
  parseModelIds,
  toModelInfos,
} from "./models";

describe("permission block for each mode", () => {
  test("Read only", () => {
    expect(permissionBlock("read_only")).toEqual({
      edit: "deny",
      bash: "deny",
      webfetch: "allow",
      "kivobot_*": "allow",
    });
  });
  test("Ask first", () => {
    expect(permissionBlock("ask")).toEqual({
      edit: "ask",
      bash: "ask",
      webfetch: "ask",
      "kivobot_*": "allow",
    });
  });
  test("Auto edit", () => {
    expect(permissionBlock("auto_edit")).toEqual({
      edit: "allow",
      bash: "ask",
      webfetch: "allow",
      "kivobot_*": "allow",
    });
  });
  test("Full auto: everything allow, keys in this order", () => {
    const block = permissionBlock("full_auto");
    expect(Object.entries(block)).toEqual([
      ["*", "allow"],
      ["read", "allow"],
      ["edit", "allow"],
      ["bash", "allow"],
      ["task", "allow"],
      ["skill", "allow"],
      ["webfetch", "allow"],
      ["websearch", "allow"],
      ["question", "allow"],
      ["external_directory", "allow"],
      ["doom_loop", "allow"],
      ["kivobot_*", "allow"],
    ]);
  });
  test("only Full auto gives no questions at all", () => {
    for (const mode of PERMISSION_MODES) {
      const block = permissionBlock(mode);
      const noQuestions = Object.values(block).every((v) => v === "allow") && "*" in block;
      expect(noQuestions).toBe(isBypass("opencode", mode));
    }
  });
});

describe("OPENCODE_CONFIG_CONTENT", () => {
  const mcp = { url: "http://127.0.0.1:47160/mcp", token: "tok" };
  test("model, permission, KivoBot server with the 5-minute limit, agent prompt", () => {
    expect(
      buildOpenCodeConfig({
        mode: "ask",
        model: "opencode/deepseek-v4.1-flash-free",
        instructions: "You are Ada.",
        mcp,
        disabledMcp: [],
      }),
    ).toEqual({
      $schema: "https://opencode.ai/config.json",
      model: "opencode/deepseek-v4.1-flash-free",
      permission: { edit: "ask", bash: "ask", webfetch: "ask", "kivobot_*": "allow" },
      mcp: {
        kivobot: {
          type: "remote",
          url: "http://127.0.0.1:47160/mcp",
          headers: { Authorization: "Bearer tok" },
          timeout: 330000,
          enabled: true,
        },
      },
      agent: { build: { prompt: "You are Ada." } },
    });
  });
  test("no model and no prompt leave those keys out; foreign servers are turned off", () => {
    const config = buildOpenCodeConfig({
      mode: "read_only",
      model: null,
      instructions: "",
      mcp,
      disabledMcp: ["github", "kivobot"],
    });
    expect("model" in config).toBe(false);
    expect("agent" in config).toBe(false);
    expect(Object.keys(config.mcp)).toEqual(["github", "kivobot"]);
    expect(config.mcp.github).toEqual({ enabled: false });
    expect(config.mcp.kivobot?.enabled).toBe(true);
  });
});

describe("models", () => {
  const listed = [
    "opencode/beam-free",
    "opencode/big-pickle",
    "opencode/deepseek-v4.1-flash-free",
    "ollama/qwen3.5:4b",
    "lmstudio/gemma4",
    "deepseek/deepseek-flash",
    "opencode/gpt-6",
  ].join("\n");

  test("parsed from `opencode models` output, nothing else kept", () => {
    expect(parseModelIds(`${listed}\n\nsome log line\nopencode/beam-free\n`)).toEqual(
      listed.split("\n"),
    );
  });

  test("tags: free and experimental for opencode free models, local for Ollama and LM Studio", () => {
    expect(modelTags("opencode/beam-free")).toEqual(["free", "experimental"]);
    expect(modelTags("opencode/big-pickle")).toEqual(["free", "experimental"]);
    expect(modelTags("ollama/qwen3.5:4b")).toEqual(["local"]);
    expect(modelTags("lmstudio/gemma4")).toEqual(["local"]);
    expect(modelTags("opencode/gpt-6")).toEqual([]);
    expect(modelTags("other/x-free")).toEqual([]);
  });

  test("the default is the preferred free model when listed, else the first free one", () => {
    expect(defaultModelId(parseModelIds(listed))).toBe("opencode/deepseek-v4.1-flash-free");
    expect(defaultModelId(["opencode/gpt-6", "opencode/iceman-free"])).toBe("opencode/iceman-free");
    expect(defaultModelId(["opencode/gpt-6"])).toBeNull();
    const infos = toModelInfos(parseModelIds(listed));
    expect(infos.filter((m) => m.isDefault).map((m) => m.id)).toEqual([
      "opencode/deepseek-v4.1-flash-free",
    ]);
    expect(infos[0]).toEqual({
      id: "opencode/beam-free",
      label: "Beam Free",
      efforts: [],
      defaultEffort: null,
      isDefault: false,
      tags: ["free", "experimental"],
      note: null,
      favorite: false,
      hidden: false,
    });
  });

  test("labels and billing", () => {
    expect(modelLabel("opencode/deepseek-v4.1-flash-free")).toBe("Deepseek V4.1 Flash Free");
    expect(billingFor(["opencode/beam-free"])).toBe("free");
    expect(billingFor(["ollama/x"])).toBe("local");
    expect(billingFor(["opencode/beam-free", "ollama/x"])).toBe("free");
    expect(billingFor(["opencode/beam-free", "openai/gpt-6"])).toBe("unknown");
    expect(billingFor([])).toBe("unknown");
  });
});

describe("MCP check", () => {
  test("foreign servers are those not KivoBot's and not disabled", () => {
    const status = parseMcpStatus({
      kivobot: { status: "connected" },
      github: { status: "connected" },
      off: { status: "disabled" },
      broken: { status: "failed", error: "x" },
      odd: "?",
    });
    expect(status).toEqual({
      kivobot: "connected",
      github: "connected",
      off: "disabled",
      broken: "failed",
      odd: "unknown",
    });
    expect(foreignServers(status ?? {})).toEqual(["broken", "github", "odd"]);
    expect(parseMcpStatus([1])).toBeNull();
  });

  test("the cache keeps names per key for 10 minutes and says when one is new", async () => {
    let now = 0;
    const cache = new ForeignMcpCache(600_000, () => now);
    expect(cache.add("a", ["x", "kivobot"])).toBe(true);
    expect(cache.add("a", ["x"])).toBe(false);
    expect(cache.get("a")).toEqual(["x"]);
    expect(cache.get("b")).toBeUndefined();
    now = 600_000;
    expect(cache.get("a")).toBeUndefined();
    let runs = 0;
    const discover = async () => {
      runs += 1;
      await Bun.sleep(10);
      return ["z", "kivobot", "y"];
    };
    const [one, two] = await Promise.all([
      cache.resolve("c", discover),
      cache.resolve("c", discover),
    ]);
    expect(one).toEqual(["y", "z"]);
    expect(two).toEqual(["y", "z"]);
    expect(runs).toBe(1);
    expect(await cache.resolve("d", async () => null)).toBeNull();
    expect(cache.get("d")).toBeUndefined();
  });

  test("the cache key follows the config location", () => {
    expect(mcpCacheKey("/bin/o", { HOME: "/h" })).not.toBe(
      mcpCacheKey("/bin/o", { HOME: "/h", XDG_CONFIG_HOME: "/x" }),
    );
  });
});
