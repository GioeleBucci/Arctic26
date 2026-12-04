import { ACTIVE_PRODUCT } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import { type Env, handleDashboardRequest } from "../index.ts";

/** These tests pin the LumenFrame demo; a fork with another active profile skips them. */
const LUMENFRAME = ACTIVE_PRODUCT.slug === "lumenframe";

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

  it.runIf(LUMENFRAME)(
    "routes /api/mock/health to MOCK_SERVICE for the public mock origin without raw fetch",
    async () => {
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
    },
  );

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

  it.runIf(LUMENFRAME)(
    "falls back to raw fetch on localhost for /api/mock/health when MOCK_SERVICE returns Miniflare 503",
    async () => {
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
    },
  );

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

interface InMemoryRunRow {
  id: string;
  active: number;
  phase: string;
  data_mode: string;
  agent_target: number;
  billing_mode: string;
  day: number;
  price_per_img_milli_eur: number;
  pack_images: number;
  pack_price_cents: number;
  you_pct: number;
  margin_pct: number;
  profit_per_agent_cents: number;
  iteration: number;
  swarm_experiment_id: string | null;
  boat_status: string;
  boat_note: string | null;
  tried_history_json: string;
  started_at: string | null;
  updated_at: string;
  stopped_at: string | null;
}

function createPersistentRunStubDb(purchases: Array<Record<string, unknown>> = []): D1Database {
  let row: InMemoryRunRow | null = null;

  return {
    prepare(sql: string) {
      let boundArgs: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          boundArgs = args;
          return stmt;
        },
        async first() {
          if (sql.includes("SELECT * FROM dashboard_run")) {
            return row ? { ...row } : null;
          }
          return { ok: 1 };
        },
        async all() {
          if (sql.includes("FROM mock_purchases WHERE experiment_id = ?")) {
            const expId = boundArgs[0];
            return {
              success: true,
              results: purchases.filter((p) => p.experiment_id === expId),
              meta: {},
            };
          }
          return { success: true, results: [], meta: {} };
        },
        async run() {
          if (sql.includes("INSERT INTO dashboard_run") && sql.includes("ON CONFLICT")) {
            row = {
              id: String(boundArgs[0]),
              active: 1,
              phase: "optimizing",
              data_mode: String(boundArgs[1]),
              agent_target: Number(boundArgs[2]),
              billing_mode: String(boundArgs[3]),
              day: Number(boundArgs[4]),
              price_per_img_milli_eur: Number(boundArgs[5]),
              pack_images: Number(boundArgs[6]),
              pack_price_cents: Number(boundArgs[7]),
              you_pct: Number(boundArgs[8]),
              margin_pct: Number(boundArgs[9]),
              profit_per_agent_cents: Number(boundArgs[10]),
              iteration: 1,
              swarm_experiment_id: null,
              boat_status: String(boundArgs[11]),
              boat_note: boundArgs[12] === null ? null : String(boundArgs[12]),
              tried_history_json: String(boundArgs[13]),
              started_at: String(boundArgs[14]),
              updated_at: String(boundArgs[15]),
              stopped_at: null,
            };
          } else if (sql.includes("INSERT INTO dashboard_run") && sql.includes("VALUES (?, 0, 'idle'")) {
            row = {
              id: String(boundArgs[0]),
              active: 0,
              phase: "idle",
              data_mode: "market",
              agent_target: 25,
              billing_mode: "credits",
              day: 90,
              price_per_img_milli_eur: 68,
              pack_images: 260,
              pack_price_cents: 1768,
              you_pct: 0,
              margin_pct: 0,
              profit_per_agent_cents: 0,
              iteration: 0,
              swarm_experiment_id: null,
              boat_status: "idle",
              boat_note: null,
              tried_history_json: "[]",
              started_at: null,
              updated_at: String(boundArgs[1]),
              stopped_at: String(boundArgs[2]),
            };
          } else if (sql.includes("UPDATE dashboard_run") && sql.includes("SET active = 0")) {
            if (row) {
              row = {
                ...row,
                active: 0,
                phase: "idle",
                updated_at: String(boundArgs[0]),
                stopped_at: String(boundArgs[1]),
              };
            }
          } else if (sql.includes("UPDATE dashboard_run") && sql.includes("SET phase = 'confirmed'")) {
            if (row && row.active === 1) {
              row = { ...row, phase: "confirmed", boat_status: "done", updated_at: String(boundArgs[0]) };
            }
          } else if (sql.includes("UPDATE dashboard_run") && sql.includes("WHERE id = ? AND active = 1")) {
            if (row && row.active === 1) {
              row = {
                ...row,
                phase: String(boundArgs[0]),
                data_mode: String(boundArgs[1]),
                billing_mode: String(boundArgs[2]),
                day: Number(boundArgs[3]),
                price_per_img_milli_eur: Number(boundArgs[4]),
                pack_images: Number(boundArgs[5]),
                pack_price_cents: Number(boundArgs[6]),
                you_pct: Number(boundArgs[7]),
                margin_pct: Number(boundArgs[8]),
                profit_per_agent_cents: Number(boundArgs[9]),
                iteration: Number(boundArgs[10]),
                swarm_experiment_id: boundArgs[11] === null ? null : String(boundArgs[11]),
                boat_status: String(boundArgs[12]),
                boat_note: boundArgs[13] === null ? null : String(boundArgs[13]),
                tried_history_json: String(boundArgs[14]),
                updated_at: String(boundArgs[15]),
              };
            }
          }
          return { success: true, results: [], meta: {} };
        },
        async raw() {
          return [];
        },
      };
      return stmt;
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

describe("arctic26-dashboard single persistent run API", () => {
  it("stops a running swarm into a confirmed run that stays open to show its results", async () => {
    const env: Env = { DB: createPersistentRunStubDb([]) };
    const origin = "https://arctic26-dashboard.derewah.workers.dev";
    const before = await handleDashboardRequest(
      new Request(`${origin}/api/run/finish`, { method: "POST" }),
      env,
    );
    expect(before.status).toBe(409);

    await handleDashboardRequest(
      new Request(`${origin}/api/run/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataMode: "mock", agentTarget: 25, boatStatus: "running" }),
      }),
      env,
    );
    const finishRes = await handleDashboardRequest(
      new Request(`${origin}/api/run/finish`, { method: "POST" }),
      env,
    );
    expect(finishRes.status).toBe(200);
    const finished = (await finishRes.json()) as {
      run: { active: boolean; phase: string; boatStatus: string };
    };
    expect(finished.run.active).toBe(true);
    expect(finished.run.phase).toBe("confirmed");
    expect(finished.run.boatStatus).toBe("done");
  });

  it("tracks one persistent run lifecycle (inactive -> active -> patched -> stopped) and blocks duplicate starts", async () => {
    const db = createPersistentRunStubDb([
      {
        id: "pur_1",
        experiment_id: "exp_active1",
        variant_id: "var_1",
        run_id: "run_1",
        creem_checkout_id: "chk_1",
        creem_order_id: "ord_1",
        creem_customer_id: "cust_1",
        amount_cents: 390,
        currency: "EUR",
        status: "paid",
        verified: 1,
        created_at: "2026-12-04T09:00:00Z",
        paid_at: "2026-12-04T09:00:05Z",
        units_used: 0,
      },
      {
        id: "pur_other",
        experiment_id: "exp_old999",
        variant_id: "var_1",
        run_id: "run_2",
        creem_checkout_id: "chk_2",
        creem_order_id: "ord_2",
        creem_customer_id: "cust_2",
        amount_cents: 1200,
        currency: "EUR",
        status: "paid",
        verified: 1,
        created_at: "2026-12-03T09:00:00Z",
        paid_at: "2026-12-03T09:00:05Z",
        units_used: 0,
      },
    ]);
    const env: Env = { DB: db };
    const origin = "https://arctic26-dashboard.derewah.workers.dev";

    // Initially inactive.
    const initialRes = await handleDashboardRequest(new Request(`${origin}/api/run`), env);
    expect(initialRes.status).toBe(200);
    const initialJson = (await initialRes.json()) as { run: { active: boolean; phase: string } };
    expect(initialJson.run.active).toBe(false);
    expect(initialJson.run.phase).toBe("idle");

    // PATCH before start returns 409.
    const patchBeforeStart = await handleDashboardRequest(
      new Request(`${origin}/api/run`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ iteration: 2 }),
      }),
      env,
    );
    expect(patchBeforeStart.status).toBe(409);

    // Start the single persistent run.
    const startRes = await handleDashboardRequest(
      new Request(`${origin}/api/run/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dataMode: "market",
          agentTarget: 25,
          day: 90,
          offer: { pricePerImg: 0.068, packImages: 260, billingMode: "credits" },
          youPct: 44,
          marginPct: 71,
          profitPerAgentEur: 4.12,
          boatStatus: "launching",
        }),
      }),
      env,
    );
    expect(startRes.status).toBe(200);
    const startedJson = (await startRes.json()) as {
      run: { active: boolean; phase: string; agentTarget: number; packPriceCents: number };
    };
    expect(startedJson.run.active).toBe(true);
    expect(startedJson.run.phase).toBe("optimizing");
    expect(startedJson.run.agentTarget).toBe(25);
    expect(startedJson.run.packPriceCents).toBe(1768);

    // Second start while active returns 409 run_already_active with the existing run.
    const duplicateStart = await handleDashboardRequest(
      new Request(`${origin}/api/run/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentTarget: 50 }),
      }),
      env,
    );
    expect(duplicateStart.status).toBe(409);
    const dupJson = (await duplicateStart.json()) as {
      error: string;
      run: { active: boolean; agentTarget: number };
    };
    expect(dupJson.error).toBe("run_already_active");
    expect(dupJson.run.agentTarget).toBe(25);

    // Patch run with Boat experiment link and confirmed clearing price.
    const patchRes = await handleDashboardRequest(
      new Request(`${origin}/api/run`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phase: "confirmed",
          iteration: 7,
          youPct: 68,
          offer: { pricePerImg: 0.032, packImages: 200, billingMode: "credits" },
          swarmExperimentId: "exp_active1",
          boatStatus: "running",
        }),
      }),
      env,
    );
    expect(patchRes.status).toBe(200);
    const patchedJson = (await patchRes.json()) as {
      run: { phase: string; swarmExperimentId: string; youPct: number; offer: { pricePerImg: number } };
    };
    expect(patchedJson.run.phase).toBe("confirmed");
    expect(patchedJson.run.swarmExperimentId).toBe("exp_active1");
    expect(patchedJson.run.youPct).toBe(68);
    expect(patchedJson.run.offer.pricePerImg).toBe(0.032);

    // Scoped purchases endpoint returns ONLY purchases for exp_active1.
    const purchRes = await handleDashboardRequest(new Request(`${origin}/api/run/purchases`), env);
    expect(purchRes.status).toBe(200);
    const purchJson = (await purchRes.json()) as {
      purchases: Array<{ id: string }>;
      verified_count: number;
      verified_revenue_cents: number;
    };
    expect(purchJson.purchases.map((p) => p.id)).toEqual(["pur_1"]);
    expect(purchJson.verified_count).toBe(1);
    expect(purchJson.verified_revenue_cents).toBe(390);

    // Stop run -> marks inactive and clears scoped purchases.
    const stopRes = await handleDashboardRequest(
      new Request(`${origin}/api/run/stop`, { method: "POST" }),
      env,
    );
    expect(stopRes.status).toBe(200);
    const stoppedJson = (await stopRes.json()) as { run: { active: boolean; phase: string } };
    expect(stoppedJson.run.active).toBe(false);
    expect(stoppedJson.run.phase).toBe("idle");

    const purchAfterStop = await handleDashboardRequest(new Request(`${origin}/api/run/purchases`), env);
    const purchAfterStopJson = (await purchAfterStop.json()) as { purchases: unknown[] };
    expect(purchAfterStopJson.purchases).toHaveLength(0);

    // Starting again after stop succeeds cleanly.
    const restartRes = await handleDashboardRequest(
      new Request(`${origin}/api/run/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentTarget: 1 }),
      }),
      env,
    );
    expect(restartRes.status).toBe(200);
    const restartedJson = (await restartRes.json()) as { run: { active: boolean; agentTarget: number } };
    expect(restartedJson.run.active).toBe(true);
    expect(restartedJson.run.agentTarget).toBe(1);
  });
});

describe("arctic26-dashboard DeepSeek pricing decision agent & Creem hooks", () => {
  const sampleActivePrice = {
    site: "LumenFrame",
    site_url: "https://generative.derewah.workers.dev",
    active_experiment_id: "exp_live01",
    active_variant: {
      id: "var_credits390",
      experiment_id: "exp_live01",
      label: "Credit Pack, 150 images for 3.90 EUR",
      pricing_model: "credits",
      price_cents: 390,
      currency: "EUR",
      unit: "150 images",
      units_included: 150,
      billing_period: null,
      creem_product_id: "prod_1yvWOoXyZHTyzsAomTuRoj",
    },
    creem_mode: "test",
    creem_configured: true,
    creem_active_product: {
      id: "prod_1yvWOoXyZHTyzsAomTuRoj",
      name: "LumenFrame - 150 images Credit Pack",
      price_cents: 390,
      currency: "EUR",
      billing_type: "onetime",
      billing_period: null,
      status: "active",
      description: "Includes 150 high-resolution API generations.",
    },
    creem_products: [],
    creem_error: null,
    updated_at: "2026-12-03T12:45:00Z",
    updated_by: "seed",
    decision_rationale: "Initial seed pricing.",
    available_variants: [],
    history: [],
  };

  it("returns 503 when VERDA_API_KEY is missing instead of faking a DeepSeek decision", async () => {
    const { fetcher: mockService } = createMockFetcher(() => Response.json(sampleActivePrice));
    const res = await handleDashboardRequest(
      new Request("https://arctic26-dashboard.derewah.workers.dev/api/pricing-agent/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
      { DB: createStubDb(), MOCK_SERVICE: mockService },
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("verda_api_key_missing");
  });

  it("runs DeepSeek on Verda with Creem active-price and auto-apply hooks over MOCK_SERVICE", async () => {
    const { fetcher: mockService, calls: mockCalls } = createMockFetcher((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/internal/creem/active-price")) {
        return Response.json(sampleActivePrice);
      }
      if (call.method === "POST" && call.url.endsWith("/api/internal/creem/apply-price")) {
        const parsed = JSON.parse(call.bodyText) as {
          pricing_model: string;
          price_cents: number;
          currency: string;
          units_included: number;
          unit?: string;
        };
        return Response.json({
          ok: true,
          history_id: "chg_abc12345",
          previous_variant: sampleActivePrice.active_variant,
          active_variant: {
            id: "var_cred320abc",
            experiment_id: "exp_liveactive",
            label: "Credit Pack, 150 images for 3.20 EUR",
            pricing_model: parsed.pricing_model,
            price_cents: parsed.price_cents,
            currency: parsed.currency,
            unit: parsed.unit ?? "150 images",
            units_included: parsed.units_included,
            billing_period: null,
            creem_product_id: "prod_creem_updated_320",
          },
          creem_mode: "test",
          creem_action: "patched",
          creem_product: {
            id: "prod_creem_updated_320",
            name: "LumenFrame - 150 images Credit Pack",
            price_cents: parsed.price_cents,
            currency: parsed.currency,
            billing_type: "onetime",
            billing_period: null,
            status: "active",
            description: "Includes 150 high-resolution API generations.",
          },
          site_url: "https://generative.derewah.workers.dev",
          updated_at: "2026-12-04T11:30:00Z",
        });
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    });

    let verdaTurn = 0;
    const verdaCalls: Array<{ url: string; model: string }> = [];
    const mockVerdaFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      verdaCalls.push({ url, model: String(body.model ?? "") });
      verdaTurn += 1;

      if (verdaTurn === 1) {
        return Response.json({
          model: "deepseek-4-1-flash-1017",
          usage: { prompt_tokens: 420, completion_tokens: 35 },
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_get_price",
                    type: "function",
                    function: { name: "get_active_creem_price", arguments: "{}" },
                  },
                ],
              },
            },
          ],
        });
      }

      return Response.json({
        model: "deepseek-4-1-flash-1017",
        usage: { prompt_tokens: 710, completion_tokens: 185 },
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "call_decide",
                  type: "function",
                  function: {
                    name: "submit_pricing_decision",
                    arguments: JSON.stringify({
                      action: "update",
                      confidence: "high",
                      summary:
                        "Drop the 150-image Credit Pack from €3.90 to €3.20 (€0.021/img) to beat fal.ai.",
                      reasoning: [
                        "Swarm buyers rejected €0.026/img in favor of fal.ai at €0.030/img pay-as-you-go.",
                        "At €3.20 for 150 images, net revenue after Creem fees stays well above the €0.010/img floor.",
                      ],
                      expected_impact: "Projected +26pp agent share recovery with 48% unit margin.",
                      config_changes: [
                        {
                          field: "price_cents",
                          from: "390",
                          to: "320",
                          reason: "Undercut fal.ai while remaining profitable after Creem fees.",
                        },
                      ],
                      recommended_pricing: {
                        pricing_model: "credits",
                        price_cents: 320,
                        currency: "EUR",
                        units_included: 150,
                        unit: "150 images",
                        billing_period: null,
                        label: "Credit Pack, 150 images for 3.20 EUR",
                      },
                    }),
                  },
                },
              ],
            },
          },
        ],
      });
    };

    const env: Env = {
      DB: createStubDb(),
      MOCK_SERVICE: mockService,
      VERDA_API_KEY: "verda_test_secret",
    };

    // 1. Read active Creem price endpoint.
    const activeRes = await handleDashboardRequest(
      new Request("https://arctic26-dashboard.derewah.workers.dev/api/pricing-agent/active-price"),
      env,
      mockVerdaFetch,
    );
    expect(activeRes.status).toBe(200);
    const activeJson = (await activeRes.json()) as { active_variant: { price_cents: number } };
    expect(activeJson.active_variant.price_cents).toBe(390);

    // 2. Run DeepSeek pricing agent with auto_apply: true.
    const decideRes = await handleDashboardRequest(
      new Request("https://arctic26-dashboard.derewah.workers.dev/api/pricing-agent/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          unit_cost_eur: 0.01,
          auto_apply: true,
          keenable_enrich: {
            summary: { total_runs: 10, bought_target: 4, bought_competitor: 6, target_share_pct: 40 },
            insights: [
              {
                vendor_name: "fal.ai",
                chosen_count: 6,
                seen_count: 10,
                share_of_runs_pct: 60,
                explanation: "fal.ai dropped to 3c/img.",
              },
            ],
          },
        }),
      }),
      env,
      mockVerdaFetch,
    );
    expect(decideRes.status).toBe(200);
    const decided = (await decideRes.json()) as {
      model_used: string;
      tokens_in: number;
      tokens_out: number;
      decision: { action: string; recommended_pricing: { price_cents: number } };
      tool_trace: Array<{ tool: string; status: string }>;
      applied: { creem_action: string; active_variant: { creem_product_id: string } } | null;
    };

    expect(decided.model_used).toBe("deepseek-4-1-flash-1017");
    expect(decided.tokens_in).toBe(1130);
    expect(decided.tokens_out).toBe(220);
    expect(decided.decision.action).toBe("update");
    expect(decided.decision.recommended_pricing.price_cents).toBe(320);
    expect(decided.tool_trace.map((t) => t.tool)).toEqual([
      "get_active_creem_price",
      "submit_pricing_decision",
      "apply_creem_price",
    ]);
    expect(decided.applied?.creem_action).toBe("patched");
    expect(decided.applied?.active_variant.creem_product_id).toBe("prod_creem_updated_320");
    expect(verdaCalls[0]?.model).toBe("deepseek-4-1-flash-1017");
    expect(
      mockCalls.some((c) => c.method === "POST" && c.url.endsWith("/api/internal/creem/apply-price")),
    ).toBe(true);
  });

  it("auto-applies to Creem even if DeepSeek sets action=keep while changing recommended_pricing", async () => {
    const { fetcher: mockService, calls: mockCalls } = createMockFetcher((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/internal/creem/active-price")) {
        return Response.json(sampleActivePrice);
      }
      if (call.method === "POST" && call.url.endsWith("/api/internal/creem/apply-price")) {
        const parsed = JSON.parse(call.bodyText) as {
          pricing_model: string;
          price_cents: number;
          currency: string;
          units_included: number;
        };
        return Response.json({
          ok: true,
          history_id: "chg_auto1234",
          previous_variant: sampleActivePrice.active_variant,
          active_variant: {
            id: "var_cred290abc",
            experiment_id: "exp_liveactive",
            label: "Credit Pack, 150 images for 2.90 EUR",
            pricing_model: parsed.pricing_model,
            price_cents: parsed.price_cents,
            currency: parsed.currency,
            unit: "150 images",
            units_included: parsed.units_included,
            billing_period: null,
            creem_product_id: "prod_creem_auto_290",
          },
          creem_mode: "test",
          creem_action: "patched",
          creem_product: null,
          site_url: "https://generative.derewah.workers.dev",
          updated_at: "2026-12-04T11:35:00Z",
        });
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    });

    const mockVerdaFetch: typeof fetch = async () =>
      Response.json({
        model: "deepseek-4-1-flash-1017",
        usage: { prompt_tokens: 300, completion_tokens: 90 },
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "call_decide_keep_diff",
                  type: "function",
                  function: {
                    name: "submit_pricing_decision",
                    arguments: JSON.stringify({
                      action: "keep",
                      confidence: "high",
                      summary: "Move to €2.90 for 150 images.",
                      reasoning: ["Wins more agents while staying profitable."],
                      expected_impact: "Higher agent conversion.",
                      config_changes: [],
                      recommended_pricing: {
                        pricing_model: "credits",
                        price_cents: 290,
                        currency: "EUR",
                        units_included: 150,
                        unit: "150 images",
                        billing_period: null,
                        label: "Credit Pack, 150 images for 2.90 EUR",
                      },
                    }),
                  },
                },
              ],
            },
          },
        ],
      });

    const res = await handleDashboardRequest(
      new Request("https://arctic26-dashboard.derewah.workers.dev/api/pricing-agent/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ auto_apply: true, unit_cost_eur: 0.01 }),
      }),
      { DB: createStubDb(), MOCK_SERVICE: mockService, VERDA_API_KEY: "verda_test_secret" },
      mockVerdaFetch,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      decision: { action: string };
      applied: { active_variant: { price_cents: number; creem_product_id: string } } | null;
    };
    expect(body.decision.action).toBe("update");
    expect(body.applied?.active_variant.price_cents).toBe(290);
    expect(body.applied?.active_variant.creem_product_id).toBe("prod_creem_auto_290");
    expect(
      mockCalls.some((c) => c.method === "POST" && c.url.endsWith("/api/internal/creem/apply-price")),
    ).toBe(true);
  });
});
