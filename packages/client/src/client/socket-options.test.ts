import { describe, expect, test } from "bun:test";
import { KivoSocket } from "./socket";

describe("KivoSocket platform options", () => {
  test("uses custom createWebSocket, healthzUrl, and fetch when connection closes before hello", async () => {
    const openedUrls: string[] = [];
    const fetchedUrls: string[] = [];
    const statuses: string[] = [];
    let fakeWs: {
      readyState: number;
      onmessage: ((event: { data: string }) => void) | null;
      onclose: (() => void) | null;
      close: () => void;
      send: (data: string) => void;
    } | null = null;

    const socket = new KivoSocket(
      "wss://192.168.1.20:47150/ws",
      {
        hello() {},
        event() {},
        live() {},
        status(s) {
          statuses.push(s);
        },
      },
      {
        healthzUrl: "https://192.168.1.20:47150/healthz",
        createWebSocket(url) {
          openedUrls.push(url);
          fakeWs = {
            readyState: 1,
            onmessage: null,
            onclose: null,
            close() {},
            send() {},
          };
          return fakeWs as unknown as WebSocket;
        },
        async fetch(url) {
          fetchedUrls.push(url);
          return new Response("ok", { status: 200 });
        },
      },
    );

    socket.connect();
    expect(openedUrls).toEqual(["wss://192.168.1.20:47150/ws"]);
    (fakeWs as { onclose: (() => void) | null } | null)?.onclose?.();
    await new Promise((r) => setTimeout(r, 20));
    socket.close();

    expect(fetchedUrls).toEqual(["https://192.168.1.20:47150/healthz"]);
    expect(statuses).toContain("signed_out");
  });
});
