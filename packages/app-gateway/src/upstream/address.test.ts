import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RefreshGuard, type RefreshOutcome } from "../oauth/access";
import { SecretFilter } from "../secrets/filter";
import { checkAddress, classifyIp, guardedFetch, pinnedFetch } from "./address";

// The address rules of master plan section 17, the secret filter, and the refresh guard.

describe("classifyIp", () => {
  test.each([
    ["93.184.216.34", "public"],
    ["2606:4700::1111", "public"],
    ["10.1.2.3", "private"],
    ["172.16.0.1", "private"],
    ["172.31.255.255", "private"],
    ["172.32.0.1", "public"],
    ["192.168.1.1", "private"],
    ["100.64.0.1", "private"],
    ["fd12:3456::1", "private"],
    ["127.0.0.1", "loopback"],
    ["127.8.8.8", "loopback"],
    ["::1", "loopback"],
    ["::ffff:127.0.0.1", "loopback"],
    ["::ffff:10.0.0.1", "private"],
    ["169.254.169.254", "forbidden"],
    ["169.254.1.1", "forbidden"],
    ["fe80::1", "forbidden"],
    ["fd00:ec2::254", "forbidden"],
    ["100.100.100.200", "forbidden"],
    ["0.0.0.0", "forbidden"],
    ["::", "forbidden"],
    ["224.0.0.1", "forbidden"],
    ["255.255.255.255", "forbidden"],
    ["ff02::1", "forbidden"],
    ["::ffff:169.254.169.254", "forbidden"],
    // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) are judged by the IPv4 address they carry.
    ["64:ff9b::93.184.216.34", "public"],
    ["64:ff9b::5db8:d822", "public"],
    ["64:ff9b::127.0.0.1", "loopback"],
    ["64:ff9b::7f00:1", "loopback"],
    ["64:ff9b::10.0.0.1", "private"],
    ["64:ff9b::c0a8:101", "private"],
    ["64:ff9b::169.254.169.254", "forbidden"],
    ["64:ff9b:1::1", "private"],
    ["2002:5db8:d822::1", "public"],
    ["2002:7f00:1::1", "loopback"],
    ["2002:c0a8:101::1", "private"],
    ["2002:0a00:1:5::9", "private"],
    ["2002:a9fe:a9fe::1", "forbidden"],
  ])("%s is %s", (ip, kind) => {
    expect(classifyIp(ip)).toBe(kind as ReturnType<typeof classifyIp>);
  });
});

describe("addresses that carry an IPv4 address (T52b review)", () => {
  const to = (...ips: string[]) => ({ lookup: async () => ips });

  test("a public name that resolves to NAT64 or 6to4 of a private address is refused", async () => {
    for (const ip of ["64:ff9b::127.0.0.1", "64:ff9b::192.168.1.1", "2002:7f00:1::1"]) {
      await expect(
        checkAddress(new URL("https://app.example.com/mcp"), "app", to(ip)),
      ).rejects.toThrow();
    }
    await expect(
      checkAddress(new URL("https://[64:ff9b::a00:1]/mcp"), "app", to()),
    ).rejects.toThrow();
    // The same forms of a public address pass.
    expect(
      await checkAddress(new URL("https://app.example.com/mcp"), "app", to("64:ff9b::5db8:d822")),
    ).toEqual(["64:ff9b::5db8:d822"]);
  });
});

describe("checkAddress", () => {
  const to = (...ips: string[]) => ({ lookup: async () => ips });
  const ok = (url: string, use: "app" | "custom" | "sign_in", ips: string[]) =>
    checkAddress(new URL(url), use, to(...ips));

  test("catalogue apps and sign-in servers must be public HTTPS", async () => {
    await ok("https://mcp.example.com/mcp", "app", ["93.184.216.34"]);
    await ok("https://auth.example.com/token", "sign_in", ["93.184.216.34", "2606:4700::1"]);
    await expect(ok("https://mcp.example.com/mcp", "app", ["10.0.0.1"])).rejects.toThrow("private");
    await expect(
      ok("https://a.example.com", "sign_in", ["93.184.216.34", "192.168.0.2"]),
    ).rejects.toThrow("private");
    await expect(ok("http://mcp.example.com/mcp", "app", ["93.184.216.34"])).rejects.toThrow(
      "https://",
    );
    await expect(ok("http://127.0.0.1:3000/mcp", "app", [])).rejects.toThrow("https://");
    await expect(ok("https://127.0.0.1/mcp", "sign_in", [])).rejects.toThrow("this Mac");
  });

  test("custom connectors may use a private network, and loopback only by its own name", async () => {
    await ok("https://nas.example.test/mcp", "custom", ["192.168.1.5"]);
    await ok("http://127.0.0.1:3000/mcp", "custom", []);
    await ok("http://[::1]:3000/mcp", "custom", []);
    await ok("http://localhost:3000/mcp", "custom", ["127.0.0.1", "::1"]);
    await expect(ok("http://192.168.1.5/mcp", "custom", [])).rejects.toThrow("https://");
    await expect(ok("https://home.example.test/mcp", "custom", ["127.0.0.1"])).rejects.toThrow(
      "points to this Mac",
    );
  });

  test("link-local, metadata, 0.0.0.0, and multicast are refused for every use", async () => {
    for (const ip of ["169.254.169.254", "fe80::1", "0.0.0.0", "224.0.0.251", "fd00:ec2::254"]) {
      for (const use of ["app", "custom", "sign_in"] as const) {
        await expect(ok("https://x.example.test/", use, [ip])).rejects.toThrow(
          "link-local, metadata",
        );
      }
    }
  });

  test("a name that does not resolve is unreachable, not refused", async () => {
    const error = await checkAddress(new URL("https://nowhere.example.test"), "app", {
      lookup: async () => {
        throw new Error("ENOTFOUND");
      },
    }).catch((e) => e);
    expect(error.code).toBe("unreachable");
  });
});

describe("guardedFetch", () => {
  test("checks the address before every request, so a name that moves is caught", async () => {
    let answer = "93.184.216.34";
    const calls: string[] = [];
    const base = (async (input: string | URL | Request) => {
      calls.push(String(input));
      return new Response("ok");
    }) as typeof fetch;
    const guarded = guardedFetch("app", { lookup: async () => [answer], fetch: base });
    expect(await (await guarded("https://mcp.example.com/mcp")).text()).toBe("ok");
    answer = "10.0.0.1";
    await expect(guarded("https://mcp.example.com/mcp")).rejects.toThrow("private");
    expect(calls).toHaveLength(1);
  });

  test("a redirect is checked before it is followed", async () => {
    const calls: string[] = [];
    const base = (async (input: string | URL | Request) => {
      calls.push(String(input));
      return new Response(null, {
        status: 302,
        headers: { location: "https://internal.example.test/x" },
      });
    }) as typeof fetch;
    const lookup = async (host: string) =>
      host === "internal.example.test" ? ["10.9.9.9"] : ["93.184.216.34"];
    const guarded = guardedFetch("sign_in", { lookup, fetch: base });
    await expect(guarded("https://auth.example.com/.well-known/x")).rejects.toThrow("private");
    // The first request went to the checked address; the redirect was never followed.
    expect(calls).toEqual(["https://93.184.216.34/.well-known/x"]);
  });
});

describe("redirects and the caller's headers (T45 review)", () => {
  test("a redirect to another host carries none of the caller's headers; the same host keeps them", async () => {
    const seen: Array<{ host: string | null; headers: Record<string, string> }> = [];
    const hops: Record<string, string> = {
      "a.example.com/start": "https://a.example.com/same",
      "a.example.com/same": "https://b.example.com/other",
      "b.example.com/other": "https://a.example.com/back",
    };
    const base = (async (input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const host = headers.get("host");
      const all: Record<string, string> = {};
      headers.forEach((value, key) => {
        if (key !== "host") all[key] = value;
      });
      seen.push({ host, headers: all });
      const next = hops[`${host}${new URL(String(input)).pathname}`];
      return next
        ? new Response(null, { status: 302, headers: { location: next } })
        : new Response("done");
    }) as typeof fetch;
    const guarded = guardedFetch("app", { lookup: async () => ["93.184.216.34"], fetch: base });
    const response = await guarded("https://a.example.com/start", {
      headers: { authorization: "Bearer secret", cookie: "s=1", "x-custom": "yes" },
    });
    expect(await response.text()).toBe("done");
    const sent = { authorization: "Bearer secret", cookie: "s=1", "x-custom": "yes" };
    expect(seen).toEqual([
      { host: "a.example.com", headers: sent },
      { host: "a.example.com", headers: sent },
      { host: "b.example.com", headers: {} },
      // Back on the first host after leaving it: still nothing.
      { host: "a.example.com", headers: {} },
    ]);
  });
});

describe("address pinning (M2, T45)", () => {
  type Seen = { url: string; host: string | null; serverName: unknown };
  function recorder(seen: Seen[], answer: () => Response = () => new Response("ok")) {
    return (async (
      input: string | URL | Request,
      init?: RequestInit & { tls?: { serverName?: string } },
    ) => {
      seen.push({
        url: String(input),
        host: new Headers(init?.headers).get("host"),
        serverName: init?.tls?.serverName,
      });
      return answer();
    }) as typeof fetch;
  }

  test("the request goes to the address the check approved, with the name kept for TLS", async () => {
    const seen: Seen[] = [];
    // The system resolver could answer differently a moment later. The fetch below never asks
    // it: it gets the checked IP address.
    const guarded = guardedFetch("app", {
      lookup: async () => ["93.184.216.34"],
      fetch: recorder(seen),
    });
    const response = await guarded("https://mcp.example.com:8443/mcp?x=1", {
      headers: { accept: "text/event-stream" },
    });
    expect(seen).toEqual([
      {
        url: "https://93.184.216.34:8443/mcp?x=1",
        host: "mcp.example.com:8443",
        serverName: "mcp.example.com",
      },
    ]);
    // A relative redirect resolves against the name, not the IP address.
    expect(response.url).toBe("https://mcp.example.com:8443/mcp?x=1");
  });

  test("a name that moves after the check cannot take the connection elsewhere", async () => {
    const seen: Seen[] = [];
    let answers = ["93.184.216.34"];
    const lookup = async () => {
      const now = answers;
      // A rebinding name: public for the check, this Mac's metadata address afterwards.
      answers = ["169.254.169.254"];
      return now;
    };
    const guarded = guardedFetch("app", { lookup, fetch: recorder(seen) });
    await guarded("https://rebind.example.com/x");
    expect(seen.map((s) => new URL(s.url).hostname)).toEqual(["93.184.216.34"]);
    // The next request is checked again, and refused before any connection.
    await expect(guarded("https://rebind.example.com/x")).rejects.toThrow("metadata");
    expect(seen).toHaveLength(1);
  });

  test("an IPv6 address is bracketed, and plain HTTP gets no TLS name", async () => {
    const seen: Seen[] = [];
    const guarded = guardedFetch("custom", {
      lookup: async () => ["fd12:3456::7"],
      fetch: recorder(seen),
    });
    await guarded("https://office.example.test/mcp");
    expect(seen[0]?.url).toBe("https://[fd12:3456::7]/mcp");
    seen.length = 0;
    await pinnedFetch(recorder(seen), new URL("http://localhost:9/x"), ["127.0.0.1"]);
    expect(seen).toEqual([
      { url: "http://127.0.0.1:9/x", host: "localhost:9", serverName: undefined },
    ]);
  });

  test("a refused connection tries the next checked address; other failures do not", async () => {
    const tried: string[] = [];
    const refusing = (refuse: string, code: string) =>
      (async (input: string | URL | Request) => {
        const host = new URL(String(input)).hostname;
        tried.push(host);
        if (host === refuse) throw Object.assign(new Error("no"), { code });
        return new Response("ok");
      }) as typeof fetch;
    const url = new URL("http://localhost:9/x");
    const response = await pinnedFetch(refusing("[::1]", "ConnectionRefused"), url, [
      "::1",
      "127.0.0.1",
    ]);
    expect(await response.text()).toBe("ok");
    expect(tried).toEqual(["[::1]", "127.0.0.1"]);

    tried.length = 0;
    await expect(
      pinnedFetch(refusing("[::1]", "ETIMEDOUT"), url, ["::1", "127.0.0.1"]),
    ).rejects.toThrow("no");
    expect(tried).toEqual(["[::1]"]);

    // A stream body is read once, so it is never sent to a second address.
    tried.length = 0;
    const body = new ReadableStream({ start: (c) => c.close() });
    await expect(
      pinnedFetch(refusing("[::1]", "ConnectionRefused"), url, ["::1", "127.0.0.1"], {
        method: "POST",
        body,
      }),
    ).rejects.toThrow("no");
    expect(tried).toEqual(["[::1]"]);
  });

  const openssl = spawnSync("openssl", ["version"]).status === 0;
  test.skipIf(!openssl)(
    "over real TLS: the certificate is checked for the name, on the pinned address",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "kivobot-pin-"));
      try {
        const run = (args: string[]) => {
          const r = spawnSync("openssl", args, { cwd: dir });
          if (r.status !== 0) throw new Error(String(r.stderr));
        };
        run([
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-keyout",
          "ca.key",
          "-out",
          "ca.pem",
          "-days",
          "2",
          "-subj",
          "/CN=KivoBot test CA",
          "-addext",
          "basicConstraints=critical,CA:TRUE",
          "-addext",
          "keyUsage=critical,keyCertSign",
        ]);
        run([
          "req",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-keyout",
          "srv.key",
          "-out",
          "srv.csr",
          "-subj",
          "/CN=pinned.test",
        ]);
        writeFileSync(join(dir, "ext.cnf"), "subjectAltName=DNS:pinned.test\n");
        run([
          "x509",
          "-req",
          "-in",
          "srv.csr",
          "-CA",
          "ca.pem",
          "-CAkey",
          "ca.key",
          "-CAcreateserial",
          "-out",
          "srv.pem",
          "-days",
          "2",
          "-extfile",
          "ext.cnf",
        ]);
        const read = (f: string) => readFileSync(join(dir, f), "utf8");
        const server = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          tls: { cert: read("srv.pem"), key: read("srv.key") },
          fetch: (req) => new Response(`host=${req.headers.get("host")}`),
        });
        try {
          const ca = read("ca.pem");
          const good = await pinnedFetch(
            fetch,
            new URL(`https://pinned.test:${server.port}/x`),
            ["127.0.0.1"],
            { tls: { ca } } as RequestInit,
          );
          expect(await good.text()).toBe(`host=pinned.test:${server.port}`);
          // The same address under another name fails the certificate check.
          await expect(
            pinnedFetch(fetch, new URL(`https://other.test:${server.port}/x`), ["127.0.0.1"], {
              tls: { ca },
            } as RequestInit),
          ).rejects.toThrow();
        } finally {
          server.stop(true);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

describe("SecretFilter", () => {
  test("cleans strings, keys, and URL-encoded copies, and ignores short values", () => {
    const filter = new SecretFilter();
    filter.add("tok/en+secret=1");
    filter.add("abc");
    expect(filter.text("x tok/en+secret=1 y")).toBe("x [redacted] y");
    expect(filter.text(`?t=${encodeURIComponent("tok/en+secret=1")}`)).toBe("?t=[redacted]");
    expect(filter.clean<unknown>({ "tok/en+secret=1": ["tok/en+secret=1", 3] })).toEqual({
      "[redacted]": ["[redacted]", 3],
    });
    expect(filter.text("abc")).toBe("abc");
    expect(filter.holds("a tok/en+secret=1")).toBe(true);
  });
});

describe("RefreshGuard", () => {
  test("one refresh at a time per app, and invalidate waits for it", async () => {
    const guard = new RefreshGuard();
    let release = () => {};
    let runs = 0;
    const slow = (generation: number) =>
      new Promise<RefreshOutcome>((done) => {
        runs++;
        release = () => done(guard.isCurrent("a", generation) ? "ok" : "none");
      });
    const first = guard.run("a", slow);
    const second = guard.run("a", slow);
    expect(runs).toBe(1);
    let invalidated = false;
    const invalidating = guard.invalidate("a").then(() => {
      invalidated = true;
    });
    await Bun.sleep(10);
    expect(invalidated).toBe(false);
    release();
    await invalidating;
    expect(await first).toBe("none");
    expect(await second).toBe("none");
  });
});
