import { type AgentRun, Experiment } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import { createServiceAwareFetch, handleSwarmWorkerRequest, type SwarmWorkerEnv } from "../index.ts";

/** Minimal in-memory D1Database fake supporting the swarm_* SQL statements. */
function createFakeD1(): D1Database {
  const experiments = new Map<
    string,
    { id: string; status: string; created_at: string; expected_runs: number; payload_json: string }
  >();
  const runs = new Map<
    string,
    {
      id: string;
      experiment_id: string;
      variant_id: string;
      outcome: string | null;
      started_at: string;
      payload_json: string;
    }
  >();
  const traces = new Map<string, { run_id: string; experiment_id: string; payload_json: string }>();
  let snapshotRow: {
    status: string;
    logs_json: string;
    result_json: string | null;
    error: string | null;
  } | null = null;

  function makeStmt(sql: string, bound: unknown[] = []): D1PreparedStatement {
    const normalized = sql.replace(/\s+/g, " ").trim();
    const stmt = {
      bind(...values: unknown[]) {
        return makeStmt(sql, values);
      },
      async first<T = unknown>(): Promise<T | null> {
        if (normalized === "SELECT 1 AS ok") {
          return { ok: 1 } as T;
        }
        if (normalized.startsWith("SELECT payload_json, expected_runs FROM swarm_experiments WHERE id = ?")) {
          const row = experiments.get(String(bound[0]));
          return row ? ({ payload_json: row.payload_json, expected_runs: row.expected_runs } as T) : null;
        }
        if (normalized.startsWith("SELECT COUNT(*) AS cnt FROM swarm_runs WHERE experiment_id = ?")) {
          const expId = String(bound[0]);
          const cnt = [...runs.values()].filter((r) => r.experiment_id === expId).length;
          return { cnt } as T;
        }
        if (
          normalized.startsWith(
            "SELECT payload_json FROM swarm_traces WHERE experiment_id = ? AND run_id = ?",
          )
        ) {
          const expId = String(bound[0]);
          const runId = String(bound[1]);
          const row = traces.get(runId);
          return row && row.experiment_id === expId ? ({ payload_json: row.payload_json } as T) : null;
        }
        if (normalized.startsWith("SELECT status, logs_json, result_json, error FROM swarm_snapshot_jobs")) {
          return (snapshotRow as T) ?? null;
        }
        return null;
      },
      async all<T = unknown>(): Promise<D1Result<T>> {
        let results: unknown[] = [];
        if (normalized.startsWith("SELECT payload_json FROM swarm_experiments ORDER BY created_at DESC")) {
          results = [...experiments.values()]
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .map((r) => ({ payload_json: r.payload_json }));
        } else if (normalized.startsWith("SELECT payload_json FROM swarm_runs WHERE experiment_id = ?")) {
          const expId = String(bound[0]);
          results = [...runs.values()]
            .filter((r) => r.experiment_id === expId)
            .map((r) => ({ payload_json: r.payload_json }));
        } else if (normalized.startsWith("SELECT payload_json FROM swarm_runs ORDER BY started_at DESC")) {
          results = [...runs.values()].map((r) => ({ payload_json: r.payload_json }));
        }
        return { success: true, results: results as T[], meta: {} as D1Result<T>["meta"] };
      },
      async run(): Promise<D1Result<unknown>> {
        if (normalized.startsWith("INSERT INTO swarm_experiments")) {
          const id = String(bound[0]);
          const status = String(bound[1]);
          const created_at = String(bound[2]);
          const hasExpected = normalized.includes("VALUES (?, ?, ?, ?, ?)");
          const expected_runs = hasExpected ? Number(bound[3]) : (experiments.get(id)?.expected_runs ?? 0);
          const payload_json = String(hasExpected ? bound[4] : bound[3]);
          experiments.set(id, { id, status, created_at, expected_runs, payload_json });
        } else if (normalized.startsWith("INSERT INTO swarm_runs")) {
          const id = String(bound[0]);
          runs.set(id, {
            id,
            experiment_id: String(bound[1]),
            variant_id: String(bound[2]),
            outcome: bound[3] === null ? null : String(bound[3]),
            started_at: String(bound[4]),
            payload_json: String(bound[5]),
          });
        } else if (normalized.startsWith("INSERT INTO swarm_traces")) {
          const run_id = String(bound[0]);
          traces.set(run_id, {
            run_id,
            experiment_id: String(bound[1]),
            payload_json: String(bound[2]),
          });
        } else if (normalized.startsWith("INSERT INTO swarm_snapshot_jobs")) {
          snapshotRow = {
            status: String(bound[1]),
            logs_json: String(bound[2]),
            result_json: bound[3] === null ? null : String(bound[3]),
            error: bound[4] === null ? null : String(bound[4]),
          };
        }
        return { success: true, results: [], meta: {} as D1Result<unknown>["meta"] };
      },
      async raw() {
        return [];
      },
    };
    return stmt as unknown as D1PreparedStatement;
  }

  return {
    prepare(sql: string) {
      return makeStmt(sql);
    },
    async batch(statements: D1PreparedStatement[]) {
      const results = [];
      for (const s of statements) {
        results.push(await s.run());
      }
      return results;
    },
    async exec() {
      return { count: 0, duration: 0 };
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  } as unknown as D1Database;
}

describe("arctic26-swarm Cloudflare Worker", () => {
  it("serves /health, /api/preflight without leaking secrets, and fixture fallback when D1 is empty", async () => {
    const env: SwarmWorkerEnv = {
      DB: createFakeD1(),
      VERDA_API_KEY: "verda_worker_secret_xyz",
      VERDA_BASE_URL: "https://inference.verda.com/v1",
      BOAT_API_KEY: "boat_worker_secret_abc",
      BOAT_SNAPSHOT: "shadow-market-buyer-v1",
      MOCK_API_URL: "https://generative.derewah.workers.dev",
    };

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/limits")) {
        return new Response(
          JSON.stringify({
            canStart: true,
            maxActiveSandboxes: 300,
            activeSandboxes: 0,
            starts: { minute: { limit: 30, remaining: 30 } },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/models")) {
        return new Response(
          JSON.stringify({ data: [{ id: "deepseek-4-1-flash-1017" }, { id: "kimi-k3-1-pro" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/health")) {
        return new Response(JSON.stringify({ ok: true, db: true, brand: "LumenFrame", creem_mode: "test" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const healthRes = await handleSwarmWorkerRequest(
      new Request("https://arctic26-swarm.derewah.workers.dev/api/health"),
      env,
      undefined,
      mockFetch,
    );
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({ ok: true, db: true, service: "swarm" });

    const preflightRes = await handleSwarmWorkerRequest(
      new Request("https://arctic26-swarm.derewah.workers.dev/api/preflight"),
      env,
      undefined,
      mockFetch,
    );
    expect(preflightRes.status).toBe(200);
    const text = await preflightRes.text();
    expect(text).not.toContain("verda_worker_secret_xyz");
    expect(text).not.toContain("boat_worker_secret_abc");
    const pf = JSON.parse(text) as {
      boat: { ok: boolean; limits: { maxConcurrent: number } };
      verda: { ok: boolean; models: string[] };
      mock: { ok: boolean; health: { brand: string } };
    };
    expect(pf.boat.ok).toBe(true);
    expect(pf.boat.limits.maxConcurrent).toBe(300);
    expect(pf.verda.models).toEqual(["deepseek-4-1-flash-1017", "kimi-k3-1-pro"]);
    expect(pf.mock.health.brand).toBe("LumenFrame");

    const expRes = await handleSwarmWorkerRequest(
      new Request("https://arctic26-swarm.derewah.workers.dev/experiments"),
      env,
      undefined,
      mockFetch,
    );
    const expBody = (await expRes.json()) as {
      source: string;
      fixture_mode: boolean;
      experiments: unknown[];
    };
    expect(expBody.source).toBe("fixture");
    expect(expBody.fixture_mode).toBe(true);
    expect(expBody.experiments.length).toBeGreaterThan(0);
  });

  it("fans out POST /experiments/run into /api/internal/run-agent and persists runs + traces in D1", async () => {
    const env: SwarmWorkerEnv = {
      DB: createFakeD1(),
      VERDA_API_KEY: "verda_secret_test",
      VERDA_BASE_URL: "https://inference.verda.com/v1",
      MOCK_API_URL: "https://generative.derewah.workers.dev",
    };

    const internalFanoutCalls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (innerInput: string | URL | Request) => {
      const innerUrl = String(innerInput);
      if (innerUrl.endsWith("/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: "Choosing LumenFrame.",
                  tool_calls: [
                    {
                      id: "c1",
                      type: "function",
                      function: {
                        name: "finish_mission",
                        arguments: JSON.stringify({
                          decision: "selected_vendor",
                          chosen_vendor: "LumenFrame",
                          chosen_url: "https://generative.derewah.workers.dev/pricing",
                          reason: "Best per-image credit pack under budget.",
                          vendors_seen: ["LumenFrame", "fal.ai"],
                        }),
                      },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
            usage: { prompt_tokens: 400, completion_tokens: 80 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === "https://arctic26-swarm.derewah.workers.dev/api/internal/run-agent") {
        internalFanoutCalls.push(url);
        const innerReq = new Request(url, init);
        return await handleSwarmWorkerRequest(innerReq, env, undefined, mockFetch);
      }
      if (url.endsWith("/api/internal/experiments")) {
        return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.endsWith("/api/internal/sessions")) {
        return new Response(
          JSON.stringify({
            session_token: "lf_abc",
            header_name: "x-lf-session",
            header_value: "lf_abc",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    };

    try {
      const launchRes = await handleSwarmWorkerRequest(
        new Request("https://arctic26-swarm.derewah.workers.dev/experiments/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Worker fanout test",
            sandbox_in_boat: false,
            agent_count: 2,
            seed: 99,
          }),
        }),
        env,
        undefined,
        mockFetch,
      );
      expect(launchRes.status).toBe(202);
      const launchBody = (await launchRes.json()) as { experiment: Experiment; status: string };
      const expId = Experiment.parse(launchBody.experiment).id;
      expect(internalFanoutCalls).toHaveLength(2);

      const runsRes = await handleSwarmWorkerRequest(
        new Request(`https://arctic26-swarm.derewah.workers.dev/experiments/${expId}/runs`),
        env,
        undefined,
        mockFetch,
      );
      expect(runsRes.status).toBe(200);
      const runsBody = (await runsRes.json()) as { source: string; runs: AgentRun[] };
      expect(runsBody.source).toBe("live");
      expect(runsBody.runs).toHaveLength(2);
      expect(
        runsBody.runs.every((r) => r.outcome === "bought_target" && r.chosen_vendor === "LumenFrame"),
      ).toBe(true);

      const firstRunId = runsBody.runs[0]?.id;
      expect(firstRunId).toBeTruthy();
      const traceRes = await handleSwarmWorkerRequest(
        new Request(`https://arctic26-swarm.derewah.workers.dev/traces/${expId}/${firstRunId}`),
        env,
        undefined,
        mockFetch,
      );
      expect(traceRes.status).toBe(200);
      expect(((await traceRes.json()) as { run_id: string }).run_id).toBe(firstRunId);

      const expAfterRes = await handleSwarmWorkerRequest(
        new Request(`https://arctic26-swarm.derewah.workers.dev/experiments/${expId}`),
        env,
        undefined,
        mockFetch,
      );
      expect(((await expAfterRes.json()) as { experiment: Experiment }).experiment.status).toBe("done");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("honors valid x-forwarded-prefix for trace_url, ignores invalid prefixes, and keeps SELF_SERVICE fan-out at /api/internal/run-agent", async () => {
    const db = createFakeD1();
    const selfServiceUrls: string[] = [];

    const env: SwarmWorkerEnv = {
      DB: db,
      VERDA_API_KEY: "verda_secret_prefix_test",
      VERDA_BASE_URL: "https://inference.verda.com/v1",
      MOCK_API_URL: "https://generative.derewah.workers.dev",
    };

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (innerInput: string | URL | Request) => {
      const innerUrl = String(innerInput);
      if (innerUrl.endsWith("/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: "Buying LumenFrame.",
                  tool_calls: [
                    {
                      id: "c1",
                      type: "function",
                      function: {
                        name: "finish_mission",
                        arguments: JSON.stringify({
                          decision: "selected_vendor",
                          chosen_vendor: "LumenFrame",
                          chosen_url: "https://generative.derewah.workers.dev/pricing",
                          reason: "Fits budget.",
                          vendors_seen: ["LumenFrame"],
                        }),
                      },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
            usage: { prompt_tokens: 200, completion_tokens: 40 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/api/internal/experiments")) {
        return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.endsWith("/api/internal/sessions")) {
        return new Response(
          JSON.stringify({
            session_token: "lf_xyz",
            header_name: "x-lf-session",
            header_value: "lf_xyz",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    };

    env.SELF_SERVICE = {
      async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
        const req = input instanceof Request && !init ? input : new Request(input as RequestInfo, init);
        selfServiceUrls.push(req.url);
        return await handleSwarmWorkerRequest(req, env, undefined, mockFetch);
      },
    } as unknown as Fetcher;

    try {
      // Valid prefix: /api/simulation
      const validLaunchRes = await handleSwarmWorkerRequest(
        new Request("https://arctic26-dashboard.derewah.workers.dev/experiments/run", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-prefix": "/api/simulation",
          },
          body: JSON.stringify({
            name: "Dashboard proxied run",
            sandbox_in_boat: false,
            agent_count: 1,
            seed: 7,
          }),
        }),
        env,
        undefined,
        mockFetch,
      );
      expect(validLaunchRes.status).toBe(202);
      const validExpId = Experiment.parse(
        ((await validLaunchRes.json()) as { experiment: unknown }).experiment,
      ).id;
      expect(selfServiceUrls).toEqual([
        "https://arctic26-dashboard.derewah.workers.dev/api/internal/run-agent",
      ]);

      const validRunsRes = await handleSwarmWorkerRequest(
        new Request(`https://arctic26-dashboard.derewah.workers.dev/experiments/${validExpId}/runs`),
        env,
        undefined,
        mockFetch,
      );
      const validRunsBody = (await validRunsRes.json()) as { runs: AgentRun[] };
      expect(validRunsBody.runs).toHaveLength(1);
      const firstRun = validRunsBody.runs[0];
      expect(firstRun?.trace_url).toBe(
        `https://arctic26-dashboard.derewah.workers.dev/api/simulation/traces/${validExpId}/${firstRun?.id}`,
      );

      // Invalid prefix: //evil.com must be ignored
      const evilLaunchRes = await handleSwarmWorkerRequest(
        new Request("https://arctic26-dashboard.derewah.workers.dev/experiments/run", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-prefix": "//evil.com",
          },
          body: JSON.stringify({
            name: "Evil prefix test",
            sandbox_in_boat: false,
            agent_count: 1,
            seed: 8,
          }),
        }),
        env,
        undefined,
        mockFetch,
      );
      expect(evilLaunchRes.status).toBe(202);
      const evilExpId = Experiment.parse(
        ((await evilLaunchRes.json()) as { experiment: unknown }).experiment,
      ).id;

      const evilRunsRes = await handleSwarmWorkerRequest(
        new Request(`https://arctic26-dashboard.derewah.workers.dev/experiments/${evilExpId}/runs`),
        env,
        undefined,
        mockFetch,
      );
      const evilRunsBody = (await evilRunsRes.json()) as { runs: AgentRun[] };
      const evilRun = evilRunsBody.runs[0];
      expect(evilRun?.trace_url).toBe(
        `https://arctic26-dashboard.derewah.workers.dev/traces/${evilExpId}/${evilRun?.id}`,
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("createServiceAwareFetch preserves Request method, headers, and body for MOCK_SERVICE and SELF_SERVICE", async () => {
    const mockReceived: Array<{ isRequest: boolean; method: string; header: string | null; body: string }> =
      [];
    const selfReceived: Array<{ isRequest: boolean; method: string; header: string | null; body: string }> =
      [];

    const env: SwarmWorkerEnv = {
      DB: createFakeD1(),
      MOCK_SERVICE: {
        async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
          const isRequest = input instanceof Request;
          const req = isRequest && !init ? input : new Request(input as RequestInfo, init);
          mockReceived.push({
            isRequest,
            method: req.method,
            header: req.headers.get("x-lf-session"),
            body: await req.text(),
          });
          return Response.json({ ok: true });
        },
      } as unknown as Fetcher,
      SELF_SERVICE: {
        async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
          const isRequest = input instanceof Request;
          const req = isRequest && !init ? input : new Request(input as RequestInfo, init);
          selfReceived.push({
            isRequest,
            method: req.method,
            header: req.headers.get("x-swarm-internal"),
            body: await req.text(),
          });
          return Response.json({ ok: true });
        },
      } as unknown as Fetcher,
    };

    const baseFetch: typeof fetch = async () => Response.json({ external: true });
    const serviceFetch = createServiceAwareFetch(
      env,
      "https://generative.derewah.workers.dev",
      "https://arctic26-dashboard.derewah.workers.dev",
      baseFetch,
    );

    const mockReq = new Request("https://generative.derewah.workers.dev/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-lf-session": "sess_123" },
      body: JSON.stringify({ variant_id: "var_1" }),
    });
    await serviceFetch(mockReq);
    expect(mockReceived).toEqual([
      {
        isRequest: true,
        method: "POST",
        header: "sess_123",
        body: JSON.stringify({ variant_id: "var_1" }),
      },
    ]);

    const selfReq = new Request("https://arctic26-dashboard.derewah.workers.dev/api/internal/run-agent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-swarm-internal": "tok_abc" },
      body: JSON.stringify({ run_id: "run_1" }),
    });
    await serviceFetch(selfReq);
    expect(selfReceived).toEqual([
      {
        isRequest: true,
        method: "POST",
        header: "tok_abc",
        body: JSON.stringify({ run_id: "run_1" }),
      },
    ]);

    // Request + init override merges init into a Request passed to MOCK_SERVICE
    const overrideReq = new Request("https://generative.derewah.workers.dev/api/checkout", {
      method: "POST",
      headers: { "x-lf-session": "sess_old" },
      body: JSON.stringify({ variant_id: "var_2" }),
    });
    await serviceFetch(overrideReq, { headers: { "x-lf-session": "sess_new" } });
    expect(mockReceived[1]).toEqual({
      isRequest: true,
      method: "POST",
      header: "sess_new",
      body: JSON.stringify({ variant_id: "var_2" }),
    });

    // URL object routes via MOCK_SERVICE without falling back to baseFetch
    await serviceFetch(new URL("https://generative.derewah.workers.dev/api/health"), {
      method: "GET",
      headers: { "x-lf-session": "sess_url" },
    });
    expect(mockReceived[2]).toEqual({
      isRequest: false,
      method: "GET",
      header: "sess_url",
      body: "",
    });
  });

  it("runs GET /api/preflight checks concurrently via Promise.all and isolates partial failures", async () => {
    const env: SwarmWorkerEnv = {
      DB: createFakeD1(),
      VERDA_API_KEY: "verda_parallel_test",
      VERDA_BASE_URL: "https://inference.verda.com/v1",
      BOAT_API_KEY: "boat_parallel_test",
      MOCK_API_URL: "https://generative.derewah.workers.dev",
    };

    let inFlight = 0;
    let maxInFlight = 0;
    let releaseAll: (() => void) | null = null;
    const allThreeStarted = new Promise<void>((resolve) => {
      releaseAll = resolve;
    });

    const parallelFetch: typeof fetch = async (input) => {
      const url = String(input);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      if (inFlight === 3) {
        releaseAll?.();
      }
      await Promise.race([allThreeStarted, new Promise((r) => setTimeout(r, 150))]);
      inFlight -= 1;

      if (url.endsWith("/limits")) {
        throw new Error("Boat API temporarily unavailable");
      }
      if (url.endsWith("/models")) {
        return Response.json({ data: [{ id: "deepseek-4-1-flash-1017" }] });
      }
      if (url.endsWith("/api/health")) {
        return Response.json({ ok: true, db: true, brand: "LumenFrame", creem_mode: "test" });
      }
      return new Response("not found", { status: 404 });
    };

    const res = await handleSwarmWorkerRequest(
      new Request("https://arctic26-dashboard.derewah.workers.dev/api/preflight"),
      env,
      undefined,
      parallelFetch,
    );
    expect(res.status).toBe(200);
    expect(maxInFlight).toBe(3);

    const pf = (await res.json()) as {
      boat: { ok: boolean; error?: string };
      verda: { ok: boolean; models?: string[] };
      mock: { ok: boolean; health?: { brand?: string } };
    };
    expect(pf.boat.ok).toBe(false);
    expect(pf.boat.error).toContain("Boat API temporarily unavailable");
    expect(pf.verda).toEqual({ ok: true, models: ["deepseek-4-1-flash-1017"] });
    expect(pf.mock.ok).toBe(true);
    expect(pf.mock.health?.brand).toBe("LumenFrame");
  });

  it("sends Boat callbacks to SWARM_PUBLIC_URL when set, else back through the calling dashboard", async () => {
    const launchCallbackUrl = async (publicUrl?: string): Promise<string | undefined> => {
      const callbacks: Array<string | undefined> = [];
      const env: SwarmWorkerEnv = {
        DB: createFakeD1(),
        VERDA_API_KEY: "verda_secret_callback_test",
        BOAT_API_KEY: "boat_secret_callback_test",
        SWARM_PUBLIC_URL: publicUrl,
        SELF_SERVICE: {
          async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
            const req = input instanceof Request && !init ? input : new Request(input as RequestInfo, init);
            callbacks.push(((await req.json()) as { callback_url?: string }).callback_url);
            return Response.json({ ok: true, launched: true }, { status: 202 });
          },
        } as unknown as Fetcher,
      };
      const res = await handleSwarmWorkerRequest(
        new Request("http://localhost:5173/experiments/run", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-prefix": "/api/simulation" },
          body: JSON.stringify({
            mode: "boat",
            agent_count: 1,
            seed: 9,
            boat_snapshot: "buyer-snapshot",
            target_origin: "",
          }),
        }),
        env,
      );
      expect(res.status).toBe(202);
      return callbacks[0];
    };

    expect(await launchCallbackUrl("https://swarm.example.workers.dev/")).toBe(
      "https://swarm.example.workers.dev/api/boat-callback",
    );
    expect(await launchCallbackUrl()).toBe("http://localhost:5173/api/simulation/api/boat-callback");
  });
});
