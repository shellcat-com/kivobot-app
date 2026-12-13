import { describe, expect, test } from "bun:test";
import type { Connection } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { t } from "../../../copy/en";
import { strongReady } from "../../connections/status";
import { FreeModelNote, ReplyStylePicker } from "./ReplyStyle";

// Reply style and the model advice in bot details (M2, T52b).

const html = (node: React.ReactNode) => renderToStaticMarkup(node);
const noop = async () => {};

describe("Reply style", () => {
  test("three parts, the picked one checked, and its help line under them", () => {
    const out = html(<ReplyStylePicker value="short" onChange={noop} />);
    for (const style of ["short", "normal", "detailed"]) {
      expect(out).toContain(`data-testid="reply-style-${style}"`);
      expect(out).toContain(t(`botTools.replyStyle.${style}` as "botTools.replyStyle.short"));
    }
    expect(out).toMatch(/value="short"[^>]*checked|checked=""[^>]*value="short"/);
    expect(out).toContain("The answer and the key detail, up to about 8 lines");
    expect(out).not.toContain("Full reasons, steps, and examples");
    expect(html(<ReplyStylePicker value="detailed" onChange={noop} />)).toContain(
      "Full reasons, steps, and examples",
    );
    expect(html(<ReplyStylePicker value="normal" onChange={noop} />)).toContain(
      "Answer first, then what you need to act",
    );
  });

  test("read only while offline", () => {
    const out = html(<ReplyStylePicker value="normal" disabled onChange={noop} />);
    expect(out.match(/disabled=""/g)?.length).toBe(3);
  });
});

describe("model advice", () => {
  test("the free-model note shows only for a provider billed as free", () => {
    expect(html(<FreeModelNote billing="free" />)).toContain(
      "Free models may give weaker answers for writing and planning.",
    );
    for (const billing of ["plan", "api_key", "local", "unknown", null] as const) {
      expect(html(<FreeModelNote billing={billing} />)).toBe("");
    }
  });

  test("a strong-model template starts on Claude Code, else Codex, else the usual rule", () => {
    const make = (id: string, kind: Connection["kind"], ready = true): Connection => ({
      ...examples.connection,
      id,
      kind,
      label: id,
      enabled: true,
      state: ready ? "connected" : "needs_sign_in",
    });
    const claude = make("claude", "claude");
    const codex = make("codex", "codex");
    const free = make("opencode", "acp");
    expect(strongReady([free, codex, claude])?.id).toBe("claude");
    expect(strongReady([free, codex, make("claude", "claude", false)])?.id).toBe("codex");
    expect(strongReady([free])).toBeNull();
  });
});
