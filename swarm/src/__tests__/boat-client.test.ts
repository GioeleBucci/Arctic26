import { describe, expect, it } from "vitest";
import { RESULT_END_MARKER, RESULT_START_MARKER } from "../agent/config.ts";
import { BoatClient } from "../boat/client.ts";
import { buildGoldenSnapshot } from "../boat/snapshot.ts";
import { createExperiment, runExperiment } from "../orchestrator/scheduler.ts";

interface RecordedCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("BoatClient and Boat experiment scheduler", () => {
  it("enforces noEnv, file path rules, retry on 429, and X-Ascii-Confirm-Delete", async () => {
    const calls: RecordedCall[] = [];
    let sandboxAttempts = 0;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? "GET";
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ method, url, headers, body });

      if (method === "POST" && url.endsWith("/sandboxes")) {
        sandboxAttempts += 1;
        if (sandboxAttempts === 1) {
          return jsonResponse({ error: "rate limited" }, 429, { "Retry-After": "1" });
        }
        return jsonResponse({
          sandboxes: [
            { id: "bx_1", state: "running", type: "small", noEnv: true },
            { id: "bx_2", state: "running", type: "small", noEnv: true },
          ],
        });
      }
      if (method === "PUT" && url.endsWith("/sandboxes/bx_1/files")) {
        return jsonResponse({ ok: true });
      }
      if (method === "POST" && url.endsWith("/sandboxes/bx_1/commands")) {
        return jsonResponse({ ok: true, exitCode: 0, stdout: "hello", stderr: "" });
      }
      if (method === "DELETE" && url.endsWith("/sandboxes/bx_1")) {
        return jsonResponse({ ok: true });
      }
      if (method === "DELETE" && url.endsWith("/sandboxes/bx_missing")) {
        return jsonResponse({ error: "not found" }, 404);
      }
      return jsonResponse({ error: "unexpected" }, 500);
    };

    const sleptMs: number[] = [];
    const client = new BoatClient({
      apiKey: "boat_test_secret_key",
      fetchImpl: fakeFetch,
      sleep: async (ms) => {
        sleptMs.push(ms);
      },
    });

    const created = await client.createSandboxes({ from: "snap-v1", count: 2 });
    expect(created.map((s) => s.id)).toEqual(["bx_1", "bx_2"]);
    expect(sleptMs).toEqual([1000]);
    expect(calls[0]?.body?.noEnv).toBe(true);
    expect(calls[0]?.body?.count).toBe(2);
    expect(calls[0]?.body?.from).toBe("snap-v1");

    await client.writeFile("bx_1", "/home/user/buyer-agent/runner.ts", "console.log(1);");
    await expect(client.writeFile("bx_1", "/etc/passwd", "nope")).rejects.toThrow(/only permits/);
    await expect(client.writeFile("bx_1", "/home/user/../etc/passwd", "nope")).rejects.toThrow(/\.\./);

    const cmd = await client.runCommand("bx_1", {
      command: "echo hi",
      env: { VERDA_API_KEY: "verda_secret_123" },
      stdin: '{"hello":true}',
      timeoutSeconds: 9999,
    });
    expect(cmd.ok).toBe(true);
    const cmdCall = calls.find((c) => c.url.endsWith("/commands"));
    expect(cmdCall?.body?.timeoutSeconds).toBe(600);
    expect((cmdCall?.body?.env as Record<string, string>)?.VERDA_API_KEY).toBe("verda_secret_123");

    await client.deleteSandbox("bx_1");
    await client.deleteSandbox("bx_missing");

    const delCall = calls.find((c) => c.method === "DELETE" && c.url.endsWith("/bx_1"));
    expect(delCall?.headers["X-Ascii-Confirm-Delete"]).toBe("bx_1");
  });

  it("deletes builder sandbox in finally even when snapshot provisioning fails", async () => {
    const deletedIds: string[] = [];

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? "GET";
      if (method === "POST" && url.endsWith("/sandboxes")) {
        return jsonResponse({ sandbox: { id: "bx_builder1", state: "running", type: "small", noEnv: true } });
      }
      if (method === "GET" && url.endsWith("/sandboxes/bx_builder1")) {
        return jsonResponse({ sandbox: { id: "bx_builder1", state: "running", type: "small", noEnv: true } });
      }
      if (method === "POST" && url.endsWith("/commands")) {
        return jsonResponse({ ok: false, success: false, exitCode: 1, stdout: "", stderr: "apt error" });
      }
      if (method === "DELETE" && url.endsWith("/sandboxes/bx_builder1")) {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        expect(headers["X-Ascii-Confirm-Delete"]).toBe("bx_builder1");
        deletedIds.push("bx_builder1");
        return jsonResponse({ ok: true });
      }
      return jsonResponse({}, 404);
    };

    const client = new BoatClient({
      apiKey: "boat_secret",
      fetchImpl: fakeFetch,
      sleep: async () => {},
    });

    await expect(buildGoldenSnapshot({ client, snapshotName: "buyer-v1", log: () => {} })).rejects.toThrow(
      /provisioning failed/,
    );
    expect(deletedIds).toEqual(["bx_builder1"]);
  });

  it("respects Boat start limits, isolates secrets to command env, and deletes all sandboxes on errors", async () => {
    let nextSandboxNum = 1;
    const deletedIds: string[] = [];
    const createBodies: Array<Record<string, unknown>> = [];
    const commandBodies: Array<Record<string, unknown>> = [];
    const sleepCalls: number[] = [];
    let fakeClockMs = Date.parse("2026-12-03T12:00:00.000Z");

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? "GET";
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;

      if (method === "GET" && url.endsWith("/limits")) {
        return jsonResponse({
          concurrency: { maxSandboxes: 2, currentSandboxes: 0 },
          starts: { minute: { limit: 2, remaining: 2, perMinute: 2 } },
        });
      }
      if (method === "POST" && url.endsWith("/sandboxes")) {
        if (body) createBodies.push(body);
        const count = Number(body?.count ?? 1);
        const sandboxes = Array.from({ length: count }, () => ({
          id: `bx_run${nextSandboxNum++}`,
          state: "running",
          type: "small",
          noEnv: true,
        }));
        return jsonResponse({ sandboxes });
      }
      if (method === "GET" && /\/sandboxes\/bx_run\d+$/.test(url)) {
        const id = url.split("/").at(-1) ?? "bx_run1";
        return jsonResponse({ sandbox: { id, state: "running", type: "small", noEnv: true } });
      }
      if (method === "PUT" && url.endsWith("/files")) {
        return jsonResponse({ ok: true });
      }
      if (method === "POST" && url.endsWith("/commands")) {
        if (body) commandBodies.push(body);
        const sandboxId = url.split("/").at(-2) ?? "bx_run1";
        // Simulate failure on the second sandbox to prove teardown + secret redaction!
        if (sandboxId === "bx_run2") {
          return jsonResponse({
            ok: false,
            success: false,
            exitCode: 1,
            stdout: "",
            stderr: "Fatal error with verda_live_secret_xyz",
          });
        }
        const stdinConfig = JSON.parse(String(body?.stdin ?? "{}")) as {
          run_id: string;
          experiment_id: string;
          variant_id: string;
          llm: { model: string };
          persona: {
            persona_id: string;
            persona_label: string;
            prompt_variant: number;
            budget_cents: number;
          };
          mission: string;
          seed: number;
        };
        const fakeOutput = {
          run: {
            id: stdinConfig.run_id,
            experiment_id: stdinConfig.experiment_id,
            variant_id: stdinConfig.variant_id,
            agent: {
              persona_id: stdinConfig.persona.persona_id,
              persona_label: stdinConfig.persona.persona_label,
              prompt_variant: stdinConfig.persona.prompt_variant,
              model: stdinConfig.llm.model,
              budget_cents: stdinConfig.persona.budget_cents,
            },
            mission: stdinConfig.mission,
            sandbox_id: sandboxId,
            started_at: "2026-12-03T12:00:05.000Z",
            ended_at: "2026-12-03T12:00:25.000Z",
            outcome: "bought_target",
            chosen_vendor: "Generative",
            reason: "Credit pack fit budget.",
            vendors_seen: ["Generative"],
            mentions_test: false,
            tokens_in: 4000,
            tokens_out: 600,
            cost_cents: 1,
            trace_url: null,
          },
          trace: {
            run_id: stdinConfig.run_id,
            experiment_id: stdinConfig.experiment_id,
            variant_id: stdinConfig.variant_id,
            model: stdinConfig.llm.model,
            seed: stdinConfig.seed,
            started_at: "2026-12-03T12:00:05.000Z",
            ended_at: "2026-12-03T12:00:25.000Z",
            steps: [],
          },
        };
        return jsonResponse({
          ok: true,
          success: true,
          exitCode: 0,
          stdout: `chromium warning\n${RESULT_START_MARKER}\n${JSON.stringify(fakeOutput)}\n${RESULT_END_MARKER}\n`,
          stderr: "",
        });
      }
      if (method === "DELETE") {
        const id = url.split("/").at(-1) ?? "";
        expect(headers["X-Ascii-Confirm-Delete"]).toBe(id);
        deletedIds.push(id);
        return jsonResponse({ ok: true });
      }
      return jsonResponse({}, 404);
    };

    const client = new BoatClient({
      apiKey: "boat_secret",
      fetchImpl: fakeFetch,
      sleep: async () => {},
    });

    const experiment = createExperiment({ name: "Boat batch test", seed: 55 });
    const result = await runExperiment({
      experiment,
      mode: "boat",
      agentCount: 3,
      boatClient: client,
      boatSnapshot: "shadow-market-buyer-v1",
      verdaApiKey: "verda_live_secret_xyz",
      traceBaseUrl: "http://127.0.0.1:4002",
      now: () => new Date(fakeClockMs),
      sleep: async (ms) => {
        sleepCalls.push(ms);
        fakeClockMs += ms;
      },
    });

    expect(result.experiment.status).toBe("done");
    expect(result.runs).toHaveLength(3);
    expect(result.cleanupErrors).toEqual([]);

    // Batch 1 = 2 sandboxes, then waited for minute window, Batch 2 = 1 sandbox
    expect(createBodies.map((b) => b.count)).toEqual([2, 1]);
    expect(createBodies.every((b) => b.noEnv === true && b.from === "shadow-market-buyer-v1")).toBe(true);
    expect(sleepCalls.length).toBe(1);

    // Every created sandbox was deleted, including bx_run2 which errored
    expect(deletedIds.sort()).toEqual(["bx_run1", "bx_run2", "bx_run3"]);

    // VERDA_API_KEY was only in command env, never in stdin or createSandboxes
    for (const cmdBody of commandBodies) {
      expect((cmdBody.env as Record<string, string>)?.VERDA_API_KEY).toBe("verda_live_secret_xyz");
      expect(String(cmdBody.stdin)).not.toContain("verda_live_secret_xyz");
    }

    // Error run redacted the secret and still produced a valid contract AgentRun
    const errorRun = result.runs.find((r) => r.sandbox_id === "bx_run2");
    expect(errorRun?.outcome).toBe("error");
    expect(errorRun?.reason).not.toContain("verda_live_secret_xyz");
    expect(errorRun?.reason).toContain("[REDACTED]");
  });

  it("supports local fallback mode with bounded concurrency and sandbox_id null", async () => {
    const experiment = createExperiment({ name: "Local fallback", seed: 21 });
    const result = await runExperiment({
      experiment,
      mode: "local",
      agentCount: 2,
      maxConcurrency: 2,
      verdaApiKey: "local_key",
      localRunnerOptions: {
        llmClient: {
          async complete() {
            return {
              content: "Done",
              toolCalls: [
                {
                  id: "c1",
                  type: "function",
                  function: {
                    name: "finish_mission",
                    arguments: JSON.stringify({
                      decision: "selected_vendor",
                      chosen_vendor: "fal.ai",
                      reason: "Lowest per-image rate under cap.",
                      vendors_seen: ["fal.ai"],
                    }),
                  },
                },
              ],
              tokensIn: 200,
              tokensOut: 50,
              finishReason: "tool_calls",
            };
          },
          getUsage: () => ({ tokensIn: 200, tokensOut: 50, costCents: 0 }),
        },
        toolchain: {
          async execute(_name, argsJson) {
            return { output: "ok", finished: JSON.parse(argsJson) };
          },
          getObservedVendors: () => [],
          close: async () => {},
        },
      },
    });

    expect(result.experiment.status).toBe("done");
    expect(result.runs).toHaveLength(2);
    expect(
      result.runs.every(
        (r) => r.sandbox_id === null && r.outcome === "bought_competitor" && r.chosen_vendor === "fal.ai",
      ),
    ).toBe(true);
  });
});
