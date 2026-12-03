import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentRun, Experiment } from "@arctic/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { createExperiment } from "../orchestrator/scheduler.ts";
import { createSwarmServer } from "../server/server.ts";
import { SwarmStore } from "../server/store.ts";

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
});
