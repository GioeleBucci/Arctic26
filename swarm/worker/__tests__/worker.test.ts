import { type AgentRun, Experiment } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import { handleSwarmWorkerRequest, type SwarmWorkerEnv } from "../index.ts";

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
});
