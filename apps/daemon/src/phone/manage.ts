import type { Hono } from "hono";
import type { PhoneAccess } from "./devices";
import type { PhoneService } from "./service";

// Settings → Phone, on the Mac's own listener only (T54). The phone listener has none of
// these routes, so a phone cannot turn phone access on or off, see the pairing code, or
// revoke a device. Every route needs the Mac page's session cookie; each one that changes
// something also needs the Mac page's own Origin. Answers are never cached: they carry the
// pairing code.
//
// GET    /phone/manage/status                  the state, the code, and the paired phones
// POST   /phone/manage/enabled                 { on: boolean }
// POST   /phone/manage/code                    a new pairing code
// DELETE /phone/manage/code                    ends the code
// POST   /phone/manage/devices/:id/revoke      unpairs a phone and closes its sockets
// POST   /phone/manage/devices/:id/access      { access: "full" | "cards" }
// POST   /phone/manage/network/allow           allows phone access on the network the Mac is on now
// GET    /phone/manage/alerts                  what the banner shows: turned on, a phone paired
// POST   /phone/manage/alerts/:id/dismiss      hides one banner
//
// The banner is not the notice the user relies on. The daemon sends a macOS notification
// itself when phone access is turned on, a network is allowed, or a phone pairs (notify.ts).
// Dismissing a banner takes none of that back. The answers to turning on, allowing a
// network, and pairing carry no alert: only the two alerts routes do. A new pairing code is refused (409) for the first 10
// seconds after phone access is turned on or a network is allowed.

export interface ManageAuth {
  sessionOk(req: Request): boolean;
  originOk(req: Request): boolean;
}

export function mountPhoneManageRoutes(
  app: Hono,
  options: { auth: () => ManageAuth | null; phone: () => PhoneService | null },
): void {
  const reads = (req: Request) => options.auth()?.sessionOk(req) === true;
  const writes = (req: Request) => reads(req) && options.auth()?.originOk(req) === true;
  const refused = () =>
    Response.json(
      { ok: false, problem: "unauthorized" },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  const answer = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });

  app.get("/phone/manage/status", (c) => {
    const phone = options.phone();
    if (!reads(c.req.raw) || !phone) return refused();
    return answer(phone.status());
  });
  app.post("/phone/manage/enabled", async (c) => {
    const phone = options.phone();
    if (!writes(c.req.raw) || !phone) return refused();
    const body = (await c.req.json().catch(() => null)) as { on?: unknown } | null;
    if (typeof body?.on !== "boolean") return answer({ ok: false, problem: "invalid" }, 400);
    return answer(await phone.setEnabled(body.on));
  });
  app.post("/phone/manage/code", (c) => {
    const phone = options.phone();
    if (!writes(c.req.raw) || !phone) return refused();
    const next = phone.newCode();
    if (next === null)
      return answer({ ok: false, problem: "unavailable", status: phone.status() }, 409);
    return answer(next);
  });
  app.post("/phone/manage/network/allow", (c) => {
    const phone = options.phone();
    if (!writes(c.req.raw) || !phone) return refused();
    return answer(phone.allowNetwork());
  });
  app.get("/phone/manage/alerts", (c) => {
    const phone = options.phone();
    if (!reads(c.req.raw) || !phone) return refused();
    return answer({ alerts: phone.alerts() });
  });
  app.post("/phone/manage/alerts/:id/dismiss", (c) => {
    const phone = options.phone();
    if (!writes(c.req.raw) || !phone) return refused();
    phone.dismissAlert(c.req.param("id"));
    return answer({ alerts: phone.alerts() });
  });
  app.delete("/phone/manage/code", (c) => {
    const phone = options.phone();
    if (!writes(c.req.raw) || !phone) return refused();
    return answer(phone.cancelCode());
  });
  app.post("/phone/manage/devices/:id/revoke", (c) => {
    const phone = options.phone();
    if (!writes(c.req.raw) || !phone) return refused();
    if (!phone.revoke(c.req.param("id"))) return answer({ ok: false, problem: "not_found" }, 404);
    return answer(phone.status());
  });
  app.post("/phone/manage/devices/:id/access", async (c) => {
    const phone = options.phone();
    if (!writes(c.req.raw) || !phone) return refused();
    const body = (await c.req.json().catch(() => null)) as { access?: unknown } | null;
    const access = body?.access;
    if (access !== "full" && access !== "cards") {
      return answer({ ok: false, problem: "invalid" }, 400);
    }
    if (!phone.setAccess(c.req.param("id"), access as PhoneAccess)) {
      return answer({ ok: false, problem: "not_found" }, 404);
    }
    return answer(phone.status());
  });
}
