import { describe, expect, it } from "vitest";
import { type Env, handleDashboardRequest } from "../index.ts";

function createStubDb(): D1Database {
  return {
    prepare() {
      return {
        bind() {
          return this;
        },
        async first() {
          return { ok: 1 };
        },
        async all() {
          return { success: true, results: [], meta: {} };
        },
        async run() {
          return { success: true, results: [], meta: {} };
        },
        async raw() {
          return [];
        },
      };
    },
    async batch() {
      return [];
    },
    async exec() {
      return { count: 0, duration: 0 };
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  } as unknown as D1Database;
}

interface RecordedCall {
  url: string;
  method: string;
  headers: Headers;
  bodyText: string;
}

function createMockFetcher(handler: (call: RecordedCall) => Response | Promise<Response>): {
  fetcher: Fetcher;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetcher = {
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const req = new Request(input as RequestInfo, init);
      const bodyText = req.method === "GET" || req.method === "HEAD" ? "" : await req.text();
      const call: RecordedCall = {
        url: req.url,
        method: req.method,
        headers: new Headers(req.headers),
        bodyText,
      };
      calls.push(call);
      return await handler(call);
    },
  } as unknown as Fetcher;
  return { fetcher, calls };
}

describe("arctic26-dashboard Worker proxy and service bindings", () => {
  it("forwards all allowlisted /api/simulation/* routes via SWARM_SERVICE, sanitizes headers, and sets Cache-Control: no-store", async () => {
    const { fetcher: swarmService, calls } = createMockFetcher((call) =>
      Response.json({ proxied: true, upstream: call.url, method: call.method }),
    );
    const env: Env = {
      DB: createStubDb(),
      SWARM_SERVICE: swarmService,
    };

    const allowedCases: Array<{
      method: string;
      path: string;
      expectedUpstream: string;
      body?: string;
    }> = [
      {
        method: "GET",
        path: "/api/simulation/health",
        expectedUpstream: "https://arctic26-dashboard.derewah.workers.dev/health",
      },
      {
        method: "GET",
        path: "/api/simulation/api/health",
        expectedUpstream: "https://arctic26-dashboard.derewah.workers.dev/api/health",
      },
      {
        method: "GET",
        path: "/api/simulation/api/preflight",
        expectedUpstream: "https://arctic26-dashboard.derewah.workers.dev/api/preflight",
      },
      {
        method: "GET",
        path: "/api/simulation/api/snapshot/status",
        expectedUpstream: "https://arctic26-dashboard.derewah.workers.dev/api/snapshot/status",
      },
      {
        method: "POST",
        path: "/api/simulation/api/snapshot/build",
        expectedUpstream: "https://arctic26-dashboard.derewah.workers.dev/api/snapshot/build",
        body: JSON.stringify({ name: "snap-1", vm_type: "small" }),
      },
      {
        method: "GET",
        path: "/api/simulation/experiments/",
        expectedUpstream: "https://arctic26-dashboard.derewah.workers.dev/experiments",
      },
      {
        method: "POST",
        path: "/api/simulation/experiments/run",
        expectedUpstream: "https://arctic26-dashboard.derewah.workers.dev/experiments/run",
        body: JSON.stringify({ name: "Stage run", agent_count: 3 }),
      },
      {
        method: "GET",
        path: "/api/simulation/experiments/exp_abc123",
        expectedUpstream: "https://arctic26-dashboard.derewah.workers.dev/experiments/exp_abc123",
      },
      {
        method: "GET",
        path: "/api/simulation/experiments/exp_abc123/runs?limit=20",
        expectedUpstream:
          "https://arctic26-dashboard.derewah.workers.dev/experiments/exp_abc123/runs?limit=20",
      },
      {
        method: "GET",
        path: "/api/simulation/traces/exp_abc123/run_xyz789",
        expectedUpstream: "https://arctic26-dashboard.derewah.workers.dev/traces/exp_abc123/run_xyz789",
      },
      {
        method: "POST",
        path: "/api/simulation/api/snapshot/build",
        expectedUpstream: "https://arctic26-dashboard.derewah.workers.dev/api/snapshot/build",
      },
    ];

    for (const tc of allowedCases) {
      const req = new Request(`https://arctic26-dashboard.derewah.workers.dev${tc.path}`, {
        method: tc.method,
        headers: {
          "Content-Type": "application/json",
          "x-swarm-internal": "spoofed-secret-token",
          "x-forwarded-prefix": "//evil.example.com",
          "transfer-encoding": "chunked",
          connection: "keep-alive",
          "content-length": "999",
        },
        body: tc.body,
      });

      const res = await handleDashboardRequest(req, env);
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("no-store");

      const lastCall = calls[calls.length - 1];
      expect(lastCall).toBeDefined();
      expect(lastCall?.url).toBe(tc.expectedUpstream);
      expect(lastCall?.method).toBe(tc.method);
      expect(lastCall?.headers.get("x-swarm-internal")).toBeNull();
      expect(lastCall?.headers.get("x-forwarded-prefix")).toBe("/api/simulation");
      expect(lastCall?.headers.get("transfer-encoding")).toBeNull();
      expect(lastCall?.headers.get("connection")).toBeNull();
      expect(lastCall?.headers.get("content-length")).toBeNull();
      if (tc.body) {
        expect(lastCall?.bodyText).toBe(tc.body);
      } else if (tc.method === "POST") {
        expect(lastCall?.bodyText).toBe("");
      }
    }

    expect(calls).toHaveLength(allowedCases.length);
  });

  it("blocks non-allowlisted paths, internal routes, malformed IDs, and disallowed methods with 404", async () => {
    const { fetcher: swarmService, calls } = createMockFetcher(() => Response.json({ ok: true }));
    const env: Env = {
      DB: createStubDb(),
      SWARM_SERVICE: swarmService,
    };

    const blockedCases: Array<{ method: string; path: string }> = [
      { method: "GET", path: "/api/simulation" },
      { method: "GET", path: "/api/simulation/" },
      { method: "POST", path: "/api/simulation/api/internal/run-agent" },
      { method: "GET", path: "/api/simulation/api/internal/run-agent" },
      { method: "POST", path: "/api/simulation/api/internal/run-agent/" },
      { method: "GET", path: "/api/simulation//health" },
      { method: "GET", path: "/api/simulation/experiments/exp_1%2f..%2fapi%2finternal%2frun-agent" },
      { method: "GET", path: "/api/simulation/runs" },
      { method: "GET", path: "/api/simulation/experiments/not_valid_id" },
      { method: "GET", path: "/api/simulation/experiments/exp_abc123/extra" },
      { method: "GET", path: "/api/simulation/traces/exp_abc123/not_a_run" },
      { method: "GET", path: "/api/simulation/traces/bad_exp/run_123" },
      { method: "DELETE", path: "/api/simulation/experiments/exp_abc123" },
      { method: "PUT", path: "/api/simulation/experiments/run" },
      { method: "OPTIONS", path: "/api/simulation/api/preflight" },
      { method: "POST", path: "/api/simulation/health" },
      { method: "GET", path: "/api/simulation/experiments/run" },
      { method: "GET", path: "/api/simulation/api/snapshot/build" },
    ];

    for (const tc of blockedCases) {
      const res = await handleDashboardRequest(
        new Request(`https://arctic26-dashboard.derewah.workers.dev${tc.path}`, {
          method: tc.method,
        }),
        env,
      );
      expect(res.status).toBe(404);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(await res.json()).toEqual({ error: "not_found" });
    }

    expect(calls).toHaveLength(0);
  });

  it("routes /api/mock/health to MOCK_SERVICE for the public mock origin without raw fetch", async () => {
    const { fetcher: mockService, calls } = createMockFetcher(() =>
      Response.json({ ok: true, db: true, brand: "LumenFrame", creem_mode: "test" }),
    );
    const rawFetchCalls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      rawFetchCalls.push(String(input));
      return Response.json({ ok: true, brand: "External" });
    };

    const env: Env = {
      DB: createStubDb(),
      MOCK_SERVICE: mockService,
    };

    const res = await handleDashboardRequest(
      new Request("https://arctic26-dashboard.derewah.workers.dev/api/mock/health"),
      env,
      mockFetch,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, brand: "LumenFrame" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://generative.derewah.workers.dev/api/health");
    expect(rawFetchCalls).toHaveLength(0);

    // External origin bypasses MOCK_SERVICE and uses fetchImpl.
    const extRes = await handleDashboardRequest(
      new Request(
        "https://arctic26-dashboard.derewah.workers.dev/api/mock/health?origin=https://example.org",
      ),
      env,
      mockFetch,
    );
    expect(extRes.status).toBe(200);
    expect(await extRes.json()).toMatchObject({ ok: true, brand: "External" });
    expect(rawFetchCalls).toEqual(["https://example.org/api/health"]);
  });

  it("falls back to local dev server on localhost when SWARM_SERVICE returns Miniflare 503 or is missing", async () => {
    const { fetcher: disconnectedSwarm } = createMockFetcher(
      () =>
        new Response('Worker "arctic26-swarm" not found.', {
          status: 503,
          headers: { "Content-Type": "text/plain" },
        }),
    );

    const devCalls: RecordedCall[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const req = new Request(input as RequestInfo, init);
      const bodyText = req.method === "GET" || req.method === "HEAD" ? "" : await req.text();
      devCalls.push({
        url: req.url,
        method: req.method,
        headers: new Headers(req.headers),
        bodyText,
      });
      return Response.json({ ok: true, source: "local-dev" }, { status: 202 });
    };

    const env: Env = {
      DB: createStubDb(),
      SWARM_SERVICE: disconnectedSwarm,
      SWARM_DEV_URL: "http://127.0.0.1:4199",
    };

    const payload = JSON.stringify({ name: "Local retry test", agent_count: 2 });
    const res = await handleDashboardRequest(
      new Request("http://localhost:5173/api/simulation/experiments/run", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-swarm-internal": "nope" },
        body: payload,
      }),
      env,
      mockFetch,
    );
    expect(res.status).toBe(202);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true, source: "local-dev" });
    expect(devCalls).toHaveLength(1);
    expect(devCalls[0]?.url).toBe("http://127.0.0.1:4199/experiments/run");
    expect(devCalls[0]?.bodyText).toBe(payload);
    expect(devCalls[0]?.headers.get("x-forwarded-prefix")).toBe("/api/simulation");
    expect(devCalls[0]?.headers.get("x-swarm-internal")).toBeNull();

    // Missing SWARM_SERVICE on 127.0.0.1 uses default http://127.0.0.1:4002.
    const defaultEnv: Env = { DB: createStubDb() };
    const defaultRes = await handleDashboardRequest(
      new Request("http://127.0.0.1:5173/api/simulation/api/preflight"),
      defaultEnv,
      mockFetch,
    );
    expect(defaultRes.status).toBe(202);
    expect(devCalls[1]?.url).toBe("http://127.0.0.1:4002/api/preflight");

    // A genuine JSON 503 from SWARM_SERVICE on localhost is NOT retried as Miniflare disconnected.
    const { fetcher: json503Swarm } = createMockFetcher(() =>
      Response.json({ error: "real_upstream_503" }, { status: 503 }),
    );
    const json503Res = await handleDashboardRequest(
      new Request("http://localhost:5173/api/simulation/api/preflight"),
      { DB: createStubDb(), SWARM_SERVICE: json503Swarm },
      mockFetch,
    );
    expect(json503Res.status).toBe(503);
    expect(await json503Res.json()).toEqual({ error: "real_upstream_503" });
    expect(devCalls).toHaveLength(2);
  });

  it("falls back to raw fetch on localhost for /api/mock/health when MOCK_SERVICE returns Miniflare 503", async () => {
    const { fetcher: disconnectedMock } = createMockFetcher(
      () => new Response('Worker "generative" not found.', { status: 503 }),
    );
    const fallbackCalls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      fallbackCalls.push(String(input));
      return Response.json({ ok: true, brand: "LumenFrame" });
    };

    const res = await handleDashboardRequest(
      new Request("http://localhost:5173/api/mock/health"),
      { DB: createStubDb(), MOCK_SERVICE: disconnectedMock },
      mockFetch,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, brand: "LumenFrame" });
    expect(fallbackCalls).toEqual(["https://generative.derewah.workers.dev/api/health"]);
  });

  it("returns 502 JSON with Cache-Control: no-store on non-local hosts when SWARM_SERVICE is unavailable or throws", async () => {
    const rawFetchCalls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      rawFetchCalls.push(String(input));
      return Response.json({ shouldNotBeCalled: true });
    };

    // Case 1: missing SWARM_SERVICE binding on production host
    const missingRes = await handleDashboardRequest(
      new Request("https://arctic26-dashboard.derewah.workers.dev/api/simulation/api/preflight"),
      { DB: createStubDb() },
      mockFetch,
    );
    expect(missingRes.status).toBe(502);
    expect(missingRes.headers.get("Cache-Control")).toBe("no-store");
    expect(await missingRes.json()).toMatchObject({ error: "swarm_service_unavailable" });

    // Case 2: SWARM_SERVICE throws on production host
    const throwingService = {
      async fetch(): Promise<Response> {
        throw new Error("Binding transport failure");
      },
    } as unknown as Fetcher;

    const throwingRes = await handleDashboardRequest(
      new Request("https://arctic26-dashboard.derewah.workers.dev/api/simulation/api/preflight"),
      { DB: createStubDb(), SWARM_SERVICE: throwingService },
      mockFetch,
    );
    expect(throwingRes.status).toBe(502);
    expect(throwingRes.headers.get("Cache-Control")).toBe("no-store");
    expect(await throwingRes.json()).toEqual({
      error: "swarm_service_unavailable",
      message: "Binding transport failure",
    });

    expect(rawFetchCalls).toHaveLength(0);
  });

  it("cancels discarded Miniflare 503 bodies, falls back when SWARM_SERVICE throws on localhost, and does not fall back when MOCK_SERVICE throws on production", async () => {
    let swarmBodyCancelled = false;
    const cancellableSwarm503 = {
      async fetch(): Promise<Response> {
        const stream = new ReadableStream({
          cancel() {
            swarmBodyCancelled = true;
          },
        });
        return new Response(stream, { status: 503, headers: { "Content-Type": "text/plain" } });
      },
    } as unknown as Fetcher;

    const devUrls: string[] = [];
    const devFetch: typeof fetch = async (input) => {
      devUrls.push(String(input));
      return Response.json({ ok: true });
    };

    const res1 = await handleDashboardRequest(
      new Request("http://localhost:5173/api/simulation/api/health"),
      { DB: createStubDb(), SWARM_SERVICE: cancellableSwarm503 },
      devFetch,
    );
    expect(res1.status).toBe(200);
    expect(swarmBodyCancelled).toBe(true);
    expect(devUrls).toEqual(["http://127.0.0.1:4002/api/health"]);

    // Localhost SWARM_SERVICE throwing falls back to local dev server, and if local dev fails returns 502.
    const throwingSwarm = {
      async fetch(): Promise<Response> {
        throw new Error("Miniflare binding error");
      },
    } as unknown as Fetcher;
    const failingDevFetch: typeof fetch = async () => {
      throw new Error("ECONNREFUSED");
    };
    const res2 = await handleDashboardRequest(
      new Request("http://localhost:5173/api/simulation/api/health"),
      { DB: createStubDb(), SWARM_SERVICE: throwingSwarm },
      failingDevFetch,
    );
    expect(res2.status).toBe(502);
    expect(res2.headers.get("Cache-Control")).toBe("no-store");
    expect(await res2.json()).toEqual({
      error: "swarm_service_unavailable",
      message: "ECONNREFUSED",
    });

    // Production MOCK_SERVICE throwing must NOT fall back to raw fetch (avoids Cloudflare Error 1042).
    const rawFetchCalls: string[] = [];
    const mockRawFetch: typeof fetch = async (input) => {
      rawFetchCalls.push(String(input));
      return Response.json({ ok: true });
    };
    const throwingMock = {
      async fetch(): Promise<Response> {
        throw new Error("MOCK_SERVICE down");
      },
    } as unknown as Fetcher;
    const prodMockRes = await handleDashboardRequest(
      new Request("https://arctic26-dashboard.derewah.workers.dev/api/mock/health"),
      { DB: createStubDb(), MOCK_SERVICE: throwingMock },
      mockRawFetch,
    );
    expect(prodMockRes.status).toBe(200);
    expect(await prodMockRes.json()).toEqual({ ok: false, error: "MOCK_SERVICE down" });
    expect(rawFetchCalls).toHaveLength(0);

    // Non-http(s) origin rejected cleanly without calling fetch.
    const badProtoRes = await handleDashboardRequest(
      new Request(
        "https://arctic26-dashboard.derewah.workers.dev/api/mock/health?origin=javascript:alert(1)",
      ),
      { DB: createStubDb(), MOCK_SERVICE: throwingMock },
      mockRawFetch,
    );
    expect(badProtoRes.status).toBe(200);
    expect(await badProtoRes.json()).toEqual({ ok: false, error: "Invalid origin protocol." });
    expect(rawFetchCalls).toHaveLength(0);
  });
});
