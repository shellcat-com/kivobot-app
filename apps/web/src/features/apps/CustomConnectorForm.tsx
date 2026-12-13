import { Button, cn, Input, ScrollArea } from "@kivobot/ui";
import { ChevronLeft, Globe, ShieldAlert } from "lucide-react";
import { useId, useState } from "react";
import { t } from "../../copy/en";
import { customUrlProblem } from "./catalog";
import { errorText } from "./data/source";
import { appsUi, type CustomPrefill } from "./ui";
import { addCustomApp, useOnline } from "./useApps";

type How = "url" | "command";

interface Errors {
  name?: string;
  url?: string;
  command?: string;
}

/**
 * A custom connector (master plan 4.17, 7.7): a name, then a web address with an optional
 * token, or a command that starts a local server. It warns to add only a server the user
 * trusts. The token lives in this form's state only until it is sent, and is never shown
 * again: the form clears it, and the detail view never has it. Opened from a registry
 * server (T45), it starts with that server's name and address.
 */
export function CustomConnectorForm(props: {
  onAdded?: (appId: string) => void;
  prefill?: CustomPrefill | undefined;
}) {
  const online = useOnline();
  const prefill = props.prefill ?? null;
  const ids = { name: useId(), url: useId(), token: useId(), command: useId(), tokenHint: useId() };
  const [name, setName] = useState(prefill?.name ?? "");
  const [how, setHow] = useState<How>("url");
  const [url, setUrl] = useState(prefill?.url ?? "");
  const [token, setToken] = useState("");
  const [command, setCommand] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function check(): Errors {
    const next: Errors = {};
    if (!name.trim()) next.name = t("apps.custom.nameRequired");
    const problem = how === "url" ? customUrlProblem(url) : null;
    if (problem === "credential") next.url = t("apps.custom.urlCredential");
    else if (problem === "placeholder") next.url = t("appsDepth.prefill.placeholder");
    else if (problem === "invalid") next.url = t("apps.custom.urlInvalid");
    if (how === "command" && !command.trim()) next.command = t("apps.custom.commandRequired");
    return next;
  }

  async function submit() {
    const found = check();
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setFailure(null);
    const sent = token.trim();
    // The token leaves the form now, whatever the answer.
    setToken("");
    try {
      // The registry name goes only with the address it came with. A changed address makes a
      // plain connector; the daemon checks this again.
      const fromRegistry =
        prefill && how === "url" && url.trim() === prefill.url
          ? { registryName: prefill.registryName }
          : {};
      const app = await addCustomApp(
        how === "url"
          ? {
              name: name.trim(),
              url: url.trim(),
              ...(sent ? { token: sent } : {}),
              ...fromRegistry,
            }
          : { name: name.trim(), command: command.trim() },
      );
      if (props.onAdded) props.onAdded(app.id);
      else appsUi().setView({ kind: "detail", appId: app.id });
    } catch (e) {
      setFailure(t("apps.custom.failed", { reason: errorText(e) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="custom-form">
      <div>
        <Button
          variant="text"
          className="-ml-3"
          icon={<ChevronLeft className="size-4" strokeWidth={1.5} aria-hidden="true" />}
          onClick={() => appsUi().setView({ kind: prefill ? "registry" : "list" })}
          data-testid="apps-back"
        >
          {prefill ? t("appsDepth.registry.title") : t("apps.back")}
        </Button>
      </div>
      <ScrollArea className="min-h-0 flex-1" label={t("apps.custom.title")}>
        <form
          noValidate
          className="flex flex-col gap-4 pr-1 pb-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-1">
            <h3 className="text-section font-semibold">{t("apps.custom.title")}</h3>
            <p className="text-small text-muted">{t("apps.custom.intro")}</p>
            {prefill ? (
              <p
                className="flex items-center gap-1 text-small text-muted"
                data-testid="custom-from-registry"
              >
                <Globe className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                {t("appsDepth.prefill.from", { name: prefill.registryName })}
              </p>
            ) : null}
          </div>
          <div
            className="flex items-start gap-2 rounded-card border-warning border-l-4 bg-surface-2 p-3 text-small"
            data-testid="custom-warning"
          >
            <ShieldAlert
              className="mt-0.5 size-4 shrink-0 text-warning"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <p>{t("apps.custom.warning")}</p>
          </div>

          <Field id={ids.name} label={t("apps.custom.name")} error={errors.name}>
            <Input
              id={ids.name}
              value={name}
              autoFocus
              placeholder={t("apps.custom.namePlaceholder")}
              invalid={errors.name !== undefined}
              onChange={(e) => setName(e.target.value)}
              {...describedBy(ids.name, errors.name)}
              data-testid="custom-name"
            />
          </Field>

          <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="pb-1 text-small font-medium">{t("apps.custom.how")}</legend>
            <div className="flex flex-wrap gap-4">
              {(["url", "command"] as const).map((value) => (
                <label
                  key={value}
                  className="flex min-h-8 cursor-pointer items-center gap-2 text-body"
                >
                  <input
                    type="radio"
                    name={ids.name}
                    value={value}
                    checked={how === value}
                    onChange={() => {
                      setHow(value);
                      setErrors({});
                    }}
                    className="size-4 accent-(--accent)"
                    data-testid={`custom-how-${value}`}
                  />
                  {value === "url" ? t("apps.custom.byUrl") : t("apps.custom.byCommand")}
                </label>
              ))}
            </div>
          </fieldset>

          {how === "url" ? (
            <>
              <Field id={ids.url} label={t("apps.custom.url")} error={errors.url}>
                <Input
                  id={ids.url}
                  type="url"
                  inputMode="url"
                  value={url}
                  placeholder={t("apps.custom.urlPlaceholder")}
                  invalid={errors.url !== undefined}
                  onChange={(e) => setUrl(e.target.value)}
                  className="font-code"
                  {...describedBy(ids.url, errors.url)}
                  data-testid="custom-url"
                />
              </Field>
              <Field id={ids.token} label={t("apps.custom.token")}>
                <Input
                  id={ids.token}
                  type="password"
                  autoComplete="off"
                  value={token}
                  aria-describedby={ids.tokenHint}
                  onChange={(e) => setToken(e.target.value)}
                  data-testid="custom-token"
                />
                <p id={ids.tokenHint} className="text-small text-muted">
                  {prefill?.needsToken ? `${t("appsDepth.prefill.needsToken")} ` : ""}
                  {t("apps.custom.tokenHint")}
                </p>
              </Field>
            </>
          ) : (
            <Field id={ids.command} label={t("apps.custom.command")} error={errors.command}>
              <Input
                id={ids.command}
                value={command}
                spellCheck={false}
                placeholder={t("apps.custom.commandPlaceholder")}
                invalid={errors.command !== undefined}
                onChange={(e) => setCommand(e.target.value)}
                className="font-code"
                {...describedBy(ids.command, errors.command)}
                data-testid="custom-command"
              />
            </Field>
          )}

          {failure ? (
            <p role="alert" className="text-small text-danger">
              {failure}
            </p>
          ) : null}
          <div className="flex justify-end">
            <Button
              type="submit"
              variant="primary"
              busy={busy}
              disabled={!online}
              {...(!online ? { disabledReason: t("apps.readOnly") } : {})}
              data-testid="custom-add"
            >
              {t("apps.custom.add")}
            </Button>
          </div>
        </form>
      </ScrollArea>
    </div>
  );
}

function describedBy(id: string, error: string | undefined) {
  return error ? { "aria-describedby": `${id}-error` } : {};
}

function Field(props: {
  id: string;
  label: string;
  error?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={props.id} className="text-small font-medium">
        {props.label}
      </label>
      {props.children}
      {props.error ? (
        <p id={`${props.id}-error`} className={cn("text-small text-danger")}>
          {props.error}
        </p>
      ) : null}
    </div>
  );
}
