import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACTIVE_PRODUCT, AgentRun, Experiment } from "@arctic/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { createExperiment } from "../orchestrator/scheduler.ts";
import { createSwarmServer } from "../server/server.ts";
import { SwarmStore } from "../server/store.ts";

/** These tests pin the LumenFrame demo; a fork with another active profile skips them. */
const LUMENFRAME = ACTIVE_PRODUCT.slug === "lumenframe";

describe("SwarmStore and HTTP server", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "arctic-swarm-test-"));
    tempDirs.push(dir);
    return dir;
  }

  it("falls back to contract fixtures when empty and switches to live data once saved", () => {
    const dir = makeTempDir();
    const store = new SwarmStore({ dataDir: dir });

    const initialExps = store.listExperiments();
    expect(initialExps.source).toBe("fixture");
    expect(initialExps.experiments.length).toBeGreaterThan(0);

    const exp = createExperiment({ name: "Live grid", seed: 88 });
    store.saveExperiment(exp);
    const run = AgentRun.parse({
      id: "run_live1",
      experiment_id: exp.id,
      variant_id: exp.variants[0]?.id ?? "var_credits500",
      agent: {
        persona_id: "indie_dev",
        persona_label: "Solo dev",
        prompt_variant: 0,
        model: "kimi-k3-1-pro",
        budget_cents: 2000,
      },
      mission: "Generate images.",
      sandbox_id: "bx_99",
      started_at: "2026-12-03T12:00:00.000Z",
      ended_at: "2026-12-03T12:01:00.000Z",
      outcome: "bought_target",
      chosen_vendor: "Generative",
      reason: "Good fit.",
      vendors_seen: ["Generative"],
      mentions_test: false,
      tokens_in: 5000,
      tokens_out: 400,
      cost_cents: 1,
      trace_url: null,
    });
    store.appendRun(exp.id, run);
    store.saveTrace(exp.id, run.id, {
      run_id: run.id,
      experiment_id: exp.id,
      variant_id: run.variant_id,
      model: run.agent.model,
      seed: 88,
      started_at: run.started_at,
      ended_at: run.ended_at ?? run.started_at,
      steps: [],
    });

    const liveExps = store.listExperiments();
    expect(liveExps.source).toBe("live");
    expect(liveExps.experiments.map((e) => e.id)).toEqual([exp.id]);
    expect(store.readTrace(exp.id, run.id)?.run_id).toBe("run_live1");
    expect(() => store.getExperiment("../etc")).toThrow();
  });

  it("serves experiments, runs, traces, and POST /experiments/run over HTTP", async () => {
    const dir = makeTempDir();
    const store = new SwarmStore({ dataDir: dir });

    const { server } = createSwarmServer({
      store,
      executeExperiment: async (opts) => {
        const variantId = opts.experiment.variants[0]?.id ?? "var_credits500";
        const run = AgentRun.parse({
          id: "run_http1",
          experiment_id: opts.experiment.id,
          variant_id: variantId,
          agent: {
            persona_id: "indie_dev",
            persona_label: "Solo dev",
            prompt_variant: 0,
            model: "deepseek-4-1-flash-1017",
            budget_cents: 2000,
          },
          mission: "Generate hero images.",
          sandbox_id: null,
          started_at: "2026-12-03T12:00:00.000Z",
          ended_at: "2026-12-03T12:00:30.000Z",
          outcome: "bought_competitor",
          chosen_vendor: "PixelForge",
          reason: "Single-image pack cost less.",
          vendors_seen: ["PixelForge"],
          mentions_test: false,
          tokens_in: 3000,
          tokens_out: 300,
          cost_cents: 1,
          trace_url: `${opts.traceBaseUrl}/traces/${opts.experiment.id}/run_http1`,
        });
        const trace = {
          run_id: run.id,
          experiment_id: opts.experiment.id,
          variant_id: variantId,
          model: run.agent.model,
          seed: opts.experiment.seed,
          started_at: run.started_at,
          ended_at: run.ended_at ?? run.started_at,
          steps: [
            { step: 1, timestamp: run.started_at, kind: "assistant" as const, content: "Comparing options" },
          ],
        };
        if (opts.onRunComplete) {
          await opts.onRunComplete(run, trace);
        }
        return {
          experiment: Experiment.parse({ ...opts.experiment, status: "done" }),
          runs: [run],
          traces: [trace],
          cleanupErrors: [],
        };
      },
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    try {
      const address = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${address.port}`;

      const healthRes = await fetch(`${base}/health`);
      expect(healthRes.status).toBe(200);
      const healthBody = (await healthRes.json()) as { ok: boolean; service: string };
      expect(healthBody.ok).toBe(true);
      expect(healthBody.service).toBe("swarm");

      const fixtureRes = await fetch(`${base}/experiments`);
      expect(fixtureRes.status).toBe(200);
      const fixtureBody = (await fixtureRes.json()) as { source: string; experiments: unknown[] };
      expect(fixtureBody.source).toBe("fixture");

      const badIdRes = await fetch(`${base}/experiments/bad-id!`);
      expect(badIdRes.status).toBe(400);

      const postRes = await fetch(`${base}/experiments/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Stage live run",
          seed: 314,
          agent_count: 1,
          mode: "local",
          sync: true,
        }),
      });
      expect(postRes.status).toBe(200);
      const postBody = (await postRes.json()) as { experiment: Experiment; runs: AgentRun[] };
      const expId = postBody.experiment.id;
      expect(Experiment.parse(postBody.experiment).status).toBe("done");
      expect(postBody.runs).toHaveLength(1);

      const expRunsRes = await fetch(`${base}/experiments/${expId}/runs`);
      expect(expRunsRes.status).toBe(200);
      const expRunsBody = (await expRunsRes.json()) as { source: string; runs: AgentRun[] };
      expect(expRunsBody.source).toBe("live");
      expect(expRunsBody.runs[0]?.id).toBe("run_http1");

      const traceRes = await fetch(`${base}/traces/${expId}/run_http1`);
      expect(traceRes.status).toBe(200);
      const traceBody = (await traceRes.json()) as { run_id: string };
      expect(traceBody.run_id).toBe("run_http1");

      const invalidVariantRes = await fetch(`${base}/experiments/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Bad variant",
          seed: 1,
          agent_count: 1,
          mode: "local",
          sync: true,
          variants: [
            {
              label: "Negative price",
              pricing_model: "credits",
              price_cents: -100,
              currency: "EUR",
              unit: "10 images",
              units_included: 10,
              billing_period: null,
            },
          ],
        }),
      });
      expect(invalidVariantRes.status).toBe(400);

      const asyncRes = await fetch(`${base}/experiments/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Async stage run",
          seed: 628,
          agent_count: 1,
          mode: "local",
        }),
      });
      expect(asyncRes.status).toBe(202);
      const asyncBody = (await asyncRes.json()) as { status: string; experiment: Experiment };
      expect(asyncBody.status).toBe("running");
      expect(Experiment.parse(asyncBody.experiment).id).toMatch(/^exp_[A-Za-z0-9]+$/);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it.runIf(LUMENFRAME)(
    "serves the minimal workbench HTML, preflight check without leaking secrets, and parameter overrides",
    async () => {
      const dir = makeTempDir();
      const store = new SwarmStore({ dataDir: dir });
      let capturedMaxSteps: number | undefined;
      let capturedBudget: number | undefined;
      let capturedPromptVariant: number | undefined;
      let capturedPersonaId: string | undefined;

      const { server } = createSwarmServer({
        store,
        envOverrides: {
          BOAT_API_KEY: "boat_super_secret_123",
          VERDA_API_KEY: "verda_super_secret_456",
          VERDA_BASE_URL: "https://inference.verda.com/v1",
          BOAT_SNAPSHOT: "shadow-market-buyer-v1",
        },
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.endsWith("/limits")) {
            return new Response(
              JSON.stringify({
                canStart: true,
                concurrency: { maxSandboxes: 300, currentSandboxes: 0 },
                starts: { minute: { perMinute: 30, remaining: 30 } },
                wallet: { balanceDollars: 100 },
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (url.endsWith("/models")) {
            return new Response(
              JSON.stringify({
                data: [{ id: "kimi-k3-1-pro" }, { id: "deepseek-4-1-flash-1017" }],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (url.endsWith("/api/health")) {
            return new Response(
              JSON.stringify({
                ok: true,
                db: true,
                brand: "LumenFrame",
                creem_mode: "test",
                creem_configured: true,
                creem_webhook_configured: true,
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          return new Response("not found", { status: 404 });
        },
        executeExperiment: async (opts) => {
          capturedMaxSteps = opts.maxSteps;
          capturedBudget = opts.budgetCentsOverride;
          capturedPromptVariant = opts.promptVariant;
          capturedPersonaId = opts.personas?.[0]?.persona_id;
          return {
            experiment: Experiment.parse({ ...opts.experiment, status: "done" }),
            runs: [],
            traces: [],
            cleanupErrors: [],
          };
        },
      });

      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve());
      });

      try {
        const address = server.address() as AddressInfo;
        const base = `http://127.0.0.1:${address.port}`;

        const htmlRes = await fetch(`${base}/`);
        expect(htmlRes.status).toBe(200);
        expect(htmlRes.headers.get("content-type")).toContain("text/html");
        const html = await htmlRes.text();
        expect(html).toContain("Swarm Test Workbench");
        expect(html).toContain("Sandbox within Boat VM");
        expect(html).toContain('<input id="sandboxInBoatInput" type="checkbox" />');
        const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html);
        expect(scriptMatch?.[1]).toBeTruthy();
        expect(() => new Function(scriptMatch?.[1] ?? "")).not.toThrow();

        const preflightRes = await fetch(`${base}/api/preflight`);
        expect(preflightRes.status).toBe(200);
        const preflightText = await preflightRes.text();
        expect(preflightText).not.toContain("boat_super_secret_123");
        expect(preflightText).not.toContain("verda_super_secret_456");

        const preflight = JSON.parse(preflightText) as {
          env: { boat_api_key_set: boolean; verda_api_key_set: boolean; boat_snapshot: string };
          boat: { ok: boolean; limits: { maxConcurrent: number; startsPerMinute: number } };
          verda: { ok: boolean; models: string[] };
          mock: { ok: boolean; health: { brand: string; creem_mode: string; creem_configured: boolean } };
        };
        expect(preflight.env.boat_api_key_set).toBe(true);
        expect(preflight.env.verda_api_key_set).toBe(true);
        expect(preflight.env.boat_snapshot).toBe("shadow-market-buyer-v1");
        expect(preflight.boat.ok).toBe(true);
        expect(preflight.boat.limits.maxConcurrent).toBe(300);
        expect(preflight.verda.ok).toBe(true);
        expect(preflight.verda.models).toEqual(["kimi-k3-1-pro", "deepseek-4-1-flash-1017"]);
        expect(preflight.mock.ok).toBe(true);
        expect(preflight.mock.health.brand).toBe("LumenFrame");
        expect(preflight.mock.health.creem_mode).toBe("test");

        const runRes = await fetch(`${base}/experiments/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            agent_count: 1,
            persona_id: "startup_founder",
            budget_cents: 4500,
            prompt_variant: 3,
            max_steps: 6,
            sync: true,
          }),
        });
        expect(runRes.status).toBe(200);
        expect(capturedPersonaId).toBe("startup_founder");
        expect(capturedBudget).toBe(4500);
        expect(capturedPromptVariant).toBe(3);
        expect(capturedMaxSteps).toBe(6);
      } finally {
        await new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        });
      }
    },
  );
});
