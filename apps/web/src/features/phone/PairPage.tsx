import { Button, Input } from "@kivobot/ui";
import { type FormEvent, useId, useState } from "react";
import { t } from "../../copy/en";
import { settingsCardClass } from "../settings/SettingsRow";
import { type PairResult, pairPhone } from "./api";
import { Fingerprint } from "./PhonePane";

// The page a phone sees before it is paired (T54). It asks for the pairing code. A code from
// the QR code arrives after #pair= and is filled in; the user still checks and presses Pair.
//
// It shows the certificate's fingerprint, and says that this proves nothing: a fake page
// from another machine on the Wi-Fi could show any numbers. The check that counts is the
// fingerprint in the browser's own certificate details against the one on the Mac.

/** A first name for the phone, from what the browser says it is. */
export function guessName(userAgent: string): string {
  if (/iPhone/i.test(userAgent)) return t("phone.page.iphone");
  if (/iPad/i.test(userAgent)) return t("phone.page.ipad");
  if (/Android/i.test(userAgent)) return t("phone.page.android");
  return t("phone.page.defaultName");
}

/** The code after #pair= in the address, taken out of the address bar. */
export function takeCodeFromHash(): string {
  const match = /^#pair=(\d{8})$/.exec(window.location.hash);
  if (!match?.[1]) return "";
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  return match[1];
}

export function problemText(result: Exclude<PairResult, { ok: true }>): string {
  switch (result.problem) {
    case "wrong":
      return t("phone.page.wrong");
    case "locked":
      return t("phone.page.locked", {
        time: result.lockedUntil
          ? new Date(result.lockedUntil).toLocaleTimeString(undefined, {
              hour: "numeric",
              minute: "2-digit",
            })
          : "",
      });
    case "full":
      return t("phone.page.full");
    case "invalid":
      return t("phone.page.invalid");
    default:
      return t("phone.page.network");
  }
}

export function PairPage(props: {
  fingerprint: string | null;
  initialCode: string;
  revoked: boolean;
  onPaired: () => void;
}) {
  const [code, setCode] = useState(props.initialCode);
  const [name, setName] = useState(() => guessName(navigator.userAgent));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const codeId = useId();
  const nameId = useId();
  const codeHelpId = useId();
  const nameHelpId = useId();
  const errorId = useId();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const digits = code.replace(/[\s-]/g, "");
    if (!/^\d{8}$/.test(digits)) {
      setError(t("phone.page.invalid"));
      return;
    }
    setBusy(true);
    setError(null);
    const result = await pairPhone(digits, name);
    if (result.ok) {
      props.onPaired();
      return;
    }
    setBusy(false);
    setError(problemText(result));
  };

  return (
    <main
      className="flex min-h-dvh justify-center bg-bg px-4 py-8 text-fg"
      data-testid="phone-pair-page"
    >
      <div className="flex w-full max-w-[420px] flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-title font-semibold">{t("phone.page.title")}</h1>
          <p className="text-small text-muted">{t("phone.page.help")}</p>
        </header>
        {props.revoked ? (
          <p role="status" className="text-small text-warning-ink" data-testid="phone-revoked">
            {t("phone.page.revoked")}
          </p>
        ) : null}
        {props.fingerprint ? (
          <section className={`flex flex-col gap-2 p-4 ${settingsCardClass}`}>
            <h2 className="text-body font-medium">{t("phone.page.fingerprint")}</h2>
            <Fingerprint value={props.fingerprint} testId="phone-page-fingerprint" />
            <p className="text-small text-muted">{t("phone.page.fingerprintHelp")}</p>
          </section>
        ) : null}
        <form
          className={`flex flex-col gap-4 p-4 ${settingsCardClass}`}
          onSubmit={(e) => void submit(e)}
          noValidate
        >
          <div className="flex flex-col gap-1">
            <label htmlFor={codeId} className="text-body font-medium">
              {t("phone.page.code")}
            </label>
            <Input
              id={codeId}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={12}
              aria-describedby={`${codeHelpId}${error ? ` ${errorId}` : ""}`}
              invalid={error !== null}
              className="min-h-11 font-code text-[1.25rem] tracking-wider tabular-nums"
              data-testid="phone-page-code"
            />
            <p id={codeHelpId} className="text-small text-muted">
              {t("phone.page.codeHelp")}
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={nameId} className="text-body font-medium">
              {t("phone.page.name")}
            </label>
            <Input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              autoComplete="off"
              aria-describedby={nameHelpId}
              className="min-h-11"
              data-testid="phone-page-name"
            />
            <p id={nameHelpId} className="text-small text-muted">
              {t("phone.page.nameHelp")}
            </p>
          </div>
          {error ? (
            <p
              id={errorId}
              role="alert"
              className="text-small text-danger"
              data-testid="phone-page-error"
            >
              {error}
            </p>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            size="lg"
            busy={busy}
            className="min-h-11 w-full"
            data-testid="phone-page-submit"
          >
            {busy ? t("phone.page.pairing") : t("phone.page.submit")}
          </Button>
        </form>
      </div>
    </main>
  );
}
