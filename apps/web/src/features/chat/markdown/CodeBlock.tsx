import { cn, IconButton } from "@kivobot/ui";
import { Check, Copy } from "lucide-react";
import { type CSSProperties, useEffect, useState } from "react";
import type { ThemedToken } from "shiki/core";
import { t } from "../../../copy/en";
import { useCopy } from "../useCopy";
import { SYNTAX_VARS, tokenize } from "./highlight";

const HIGHLIGHT_DELAY_MS = 120;

/**
 * A fenced code block: the language, a Copy button, and the code in the code font. Word wrap
 * follows the appearance setting (`--code-white-space`). Highlighting arrives a moment later;
 * while text streams in, the part already highlighted stays and the rest shows plain.
 */
export function CodeBlock(props: { code: string; language: string | null }) {
  const { code, language } = props;
  const [tokens, setTokens] = useState<{ code: string; lines: ThemedToken[][] } | null>(null);
  const { copied, copy } = useCopy();

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void tokenize(code, language).then((lines) => {
        if (!cancelled && lines) setTokens({ code, lines });
      });
    }, HIGHLIGHT_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [code, language]);

  const usable = tokens !== null && code.startsWith(tokens.code) ? tokens : null;
  const tail = usable ? code.slice(usable.code.length) : code;

  return (
    <figure
      className="my-0 overflow-hidden rounded-card bg-surface-1"
      data-testid="code-block"
      aria-label={language ? t("chat.code.language", { language }) : undefined}
    >
      <figcaption className="flex h-8 items-center justify-between gap-2 pr-1 pl-3 text-caption text-muted">
        {language ? (
          <span className="font-code lowercase">{language}</span>
        ) : (
          <span>{t("replies.code.noLanguage")}</span>
        )}
        <IconButton
          label={copied ? t("chat.code.copied") : t("chat.code.copy")}
          onClick={() => void copy(code)}
        >
          {copied ? (
            <Check className="size-4" strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <Copy className="size-4" strokeWidth={1.5} aria-hidden="true" />
          )}
        </IconButton>
      </figcaption>
      <pre
        className="overflow-x-auto px-3 pb-3 font-code text-code text-fg [white-space:var(--code-white-space,pre)] [overflow-wrap:anywhere]"
        style={SYNTAX_VARS as CSSProperties}
      >
        <code>
          {usable
            ? usable.lines.map((line, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: lines have no identity but their place.
                <span key={i}>
                  {line.map((token, j) => (
                    <span
                      // biome-ignore lint/suspicious/noArrayIndexKey: tokens have no identity but their place.
                      key={j}
                      style={token.color ? { color: token.color } : undefined}
                      className={cn(token.fontStyle === 1 && "italic")}
                    >
                      {token.content}
                    </span>
                  ))}
                  {i < usable.lines.length - 1 ? "\n" : ""}
                </span>
              ))
            : null}
          {tail}
        </code>
      </pre>
    </figure>
  );
}
