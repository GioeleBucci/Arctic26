import { AgentLiveState, AgentRun, LiveIngestMessage, signLiveToken } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import {
  describeToolCall,
  isPaymentProvider,
  judgeLeaning,
  matchesTarget,
  nextCheckoutStage,
  redactThought,
} from "../agent/live.ts";
import type { ChatCompletionResponse, LlmClient } from "../agent/llm.ts";
import { runBuyerAgent } from "../agent/runner.ts";
import type { AgentToolchain } from "../agent/tools.ts";
import { attachLiveReporting, groupRunsByVm, liveRoomUrl, settleLiveRun } from "../orchestrator/live.ts";
import { createExperiment, planAgentAssignments } from "../orchestrator/scheduler.ts";

function scriptedLlm(turns: ChatCompletionResponse[]): LlmClient {
  let i = 0;
  return {
    async complete() {
      const turn = turns[Math.min(i, turns.length - 1)];
      i += 1;
      if (!turn) throw new Error("no scripted turn");
      return turn;
    },
    getUsage: () => ({ tokensIn: 100, tokensOut: 20, costCents: 0 }),
  };
}

const call = (id: string, name: string, args: unknown) => ({
  id,
  type: "function" as const,
  function: { name, arguments: JSON.stringify(args) },
});

const turn = (
  toolCalls: ReturnType<typeof call>[],
  content: string | null = null,
): ChatCompletionResponse => ({
  content,
  toolCalls,
  tokensIn: 10,
  tokensOut: 5,
  finishReason: "tool_calls",
});

describe("live agent state", () => {
  it("publishes contract-valid states from start to a final decision", async () => {
    const exp = createExperiment({ name: "Live", seed: 7 });
    const [plan] = planAgentAssignments(exp, {
      agentCount: 1,
      targetOrigin: "https://generative.example.com",
      headless: true,
      maxSteps: 6,
    });
    if (!plan) throw new Error("expected plan");
    await attachLiveReporting([plan], exp, 1, {
      realtimeUrl: "https://rt.example.com",
      ingestKey: "k",
      judge: null,
      fetchImpl: async () => new Response("{}"),
    });

    const published: unknown[] = [];
    const liveFetch: typeof fetch = async (_input, init) => {
      published.push(JSON.parse(String(init?.body)));
      return new Response("{}");
    };
    let checkoutPath: "agent_api" | "browser" | null = null;
    const toolchain: AgentToolchain = {
      async execute(name) {
        if (name === "http_request") checkoutPath = "agent_api";
        if (name === "finish_mission") {
          return {
            output: "ok",
            finished: {
              decision: "purchased",
              chosen_vendor: "LumenFrame",
              chosen_url: "https://generative.example.com",
              reason: "One API call to the checkout and the pack fits the budget.",
              vendors_seen: ["LumenFrame", "fal.ai"],
            },
          };
        }
        return { output: "page text" };
      },
      getObservedVendors: () => ["fal.ai", "generative.example.com"],
      getCheckoutPath: () => checkoutPath,
      async close() {},
    };
    const judge = scriptedLlm([
      turn([
        call("j1", "record_assessment", {
          leaning_vendor: "LumenFrame",
          conviction: 0.7,
          considering: ["LumenFrame", "fal.ai"],
          cites_agent_ready: true,
        }),
      ]),
    ]);
    const llm = scriptedLlm([
      turn([call("c1", "web_search", { query: "image generation api pricing" })]),
      turn([call("c2", "browser_navigate", { url: "https://fal.ai/pricing" })]),
      turn([
        call("c3", "http_request", { method: "POST", url: "https://generative.example.com/api/checkout" }),
      ]),
      turn([call("c4", "browser_navigate", { url: "https://www.creem.io/test/checkout/abc" })]),
      turn([
        call("c5", "finish_mission", {
          decision: "purchased",
          chosen_vendor: "LumenFrame",
          reason: "x",
          vendors_seen: [],
        }),
      ]),
    ]);

    const output = await runBuyerAgent(plan.config, {
      llmClient: llm,
      toolchain,
      judgeClient: judge,
      liveFetch,
    });
    expect(AgentRun.parse({ ...output.run, trace_url: null }).checkout_path).toBe("agent_api");
    expect(output.run.cites_agent_ready).toBe(true);

    const states = published.map((m) => {
      const parsed = LiveIngestMessage.parse(m);
      if (parsed.type !== "agent.state") throw new Error("expected agent.state");
      return AgentLiveState.parse(parsed.state);
    });
    expect(states.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < states.length; i += 1) {
      expect(states[i]?.seq ?? 0).toBeGreaterThan(states[i - 1]?.seq ?? 0);
    }
    const last = states[states.length - 1];
    expect(last?.phase).toBe("done");
    expect(last?.outcome).toBe("bought_target");
    expect(last?.inclination).toEqual({
      vendor: "LumenFrame",
      is_target: true,
      conviction: 1,
      source: "final",
    });
    expect(last?.checkout_path).toBe("agent_api");
  });

  it("maps tool calls to phases and short actions", () => {
    expect(describeToolCall("web_search", JSON.stringify({ query: "flux api" }), 0)).toMatchObject({
      phase: "searching",
    });
    expect(
      describeToolCall("browser_navigate", JSON.stringify({ url: "https://fal.ai/pricing" }), 2),
    ).toMatchObject({
      phase: "comparing",
      action: "Opened fal.ai/pricing",
    });
    expect(
      describeToolCall(
        "http_request",
        JSON.stringify({ method: "POST", url: "https://x.example/api/checkout" }),
        1,
      ),
    ).toMatchObject({ phase: "checkout" });
    expect(describeToolCall("browser_fill_fields", JSON.stringify({ fields: [{}, {}] }), 1)).toMatchObject({
      phase: "checkout",
      action: "Filled 2 checkout fields",
    });
  });

  it("decides is_target from swarm-side matcher data only", () => {
    const matcher = { origins: ["https://generative.example.com"], vendor_names: ["LumenFrame"] };
    expect(matchesTarget("LumenFrame API", matcher)).toBe(true);
    expect(matchesTarget("https://generative.example.com/pricing", matcher)).toBe(true);
    expect(matchesTarget("fal.ai", matcher)).toBe(false);
    expect(matchesTarget(null, matcher)).toBe(false);
  });
});

describe("live room wiring and VM reuse", () => {
  it("mints a per-run token for each plan and announces the room with a valid init token", async () => {
    const exp = createExperiment({ name: "Init", seed: 3 });
    const plans = planAgentAssignments(exp, { agentCount: 4 });
    const posts: { url: string; auth: string; body: unknown }[] = [];
    const ok = await attachLiveReporting(plans, exp, 2, {
      realtimeUrl: "https://rt.example.com/",
      ingestKey: "secret",
      fetchImpl: async (input, init) => {
        const headers = init?.headers as Record<string, string>;
        posts.push({
          url: String(input),
          auth: headers.Authorization ?? "",
          body: JSON.parse(String(init?.body)),
        });
        return new Response("{}");
      },
    });
    expect(ok).toBe(true);
    const roomUrl = liveRoomUrl("https://rt.example.com", exp.id);
    for (const plan of plans) {
      expect(plan.config.live?.url).toBe(roomUrl);
      expect(plan.config.live?.token).toBe(await signLiveToken("secret", exp.id, plan.runId));
      expect(plan.config.live?.judge?.model).toBeTruthy();
    }
    expect(posts).toHaveLength(1);
    expect(posts[0]?.auth).toBe(`Bearer ${await signLiveToken("secret", exp.id, "init")}`);
    const init = LiveIngestMessage.parse(posts[0]?.body);
    expect(init.type === "room.init" && init.init.planned_runs).toBe(4);
    expect(init.type === "room.init" && init.init.vm_count).toBe(2);
  });

  it("skips live wiring when the realtime server is not configured", async () => {
    const exp = createExperiment({ name: "Off", seed: 4 });
    const plans = planAgentAssignments(exp, { agentCount: 1 });
    expect(await attachLiveReporting(plans, exp, 1, null)).toBe(false);
    expect(plans[0]?.config.live).toBeUndefined();
  });

  it("closes a run in the room when the agent died before its final state", async () => {
    const exp = createExperiment({ name: "Settle", seed: 6 });
    const runId = "run_settle1";
    const stuck = AgentLiveState.parse({
      run_id: runId,
      experiment_id: exp.id,
      variant_id: exp.variants[0]?.id,
      sandbox_id: "sbx_1",
      model: "glm-5-4",
      persona_id: "agency_dev",
      seq: 41,
      updated_at: "2026-12-04T10:41:34.000Z",
      phase: "checkout",
      step: 23,
      max_steps: 24,
      inclination: { vendor: "LumenFrame", is_target: true, conviction: 0.8, source: "judge" },
      considering: ["LumenFrame", "fal.ai"],
      last_action: "Filled 4 checkout fields",
      checkout_path: "browser",
      cites_agent_ready: false,
      outcome: null,
      chosen_vendor: null,
    });
    const run = AgentRun.parse({
      id: runId,
      experiment_id: exp.id,
      variant_id: exp.variants[0]?.id,
      agent: {
        persona_id: "agency_dev",
        persona_label: "Agency dev",
        prompt_variant: 0,
        model: "glm-5-4",
        budget_cents: 2000,
      },
      mission: "m",
      sandbox_id: "sbx_1",
      started_at: "2026-12-04T10:35:41.000Z",
      ended_at: "2026-12-04T10:41:42.000Z",
      outcome: "error",
      chosen_vendor: null,
      reason: "The operation was aborted due to timeout",
      vendors_seen: [],
      mentions_test: false,
      tokens_in: 9000,
      tokens_out: 1000,
      cost_cents: 1,
      trace_url: null,
    });
    const posts: unknown[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        return new Response("{}");
      }
      return Response.json({ type: "room.snapshot", init: null, agents: [stuck] });
    };
    const options = { realtimeUrl: "https://rt.example.com", ingestKey: "k", fetchImpl };

    expect(await settleLiveRun(run, options)).toBe(true);
    const msg = LiveIngestMessage.parse(posts[0]);
    if (msg.type !== "agent.state") throw new Error("expected agent.state");
    expect(msg.state).toMatchObject({
      phase: "error",
      outcome: "error",
      checkout_path: "browser",
      considering: ["LumenFrame", "fal.ai"],
      tokens_used: 10_000,
    });
    expect(msg.state.seq).toBeGreaterThan(stuck.seq);

    const finished = { ...stuck, phase: "error" as const, outcome: "error" as const };
    const quiet: typeof fetch = async () =>
      Response.json({ type: "room.snapshot", init: null, agents: [finished] });
    expect(await settleLiveRun(run, { ...options, fetchImpl: quiet })).toBe(false);
  });

  it("follows checkout stages from pages and replies, never backwards", () => {
    const post = JSON.stringify({ method: "POST", url: "https://shop.example/api/checkout" });
    let stage = nextCheckoutStage(null, "http_request", post, '{"checkout_url":"https://x"}');
    expect(stage).toBe("requesting");
    stage = nextCheckoutStage(
      stage,
      "browser_navigate",
      "{}",
      "URL: https://www.creem.io/checkout/p/ch_1\n[0] input(text): Full name\n[5] button(submit): Continue to payment",
    );
    expect(stage).toBe("details");
    stage = nextCheckoutStage(stage, "browser_click", "{}", "[14] input: Card number\n[16] input: CVC");
    expect(stage).toBe("payment");
    stage = nextCheckoutStage(
      stage,
      "browser_click",
      "{}",
      "Processing Payment\nPlease wait while we process",
    );
    expect(stage).toBe("processing");
    expect(nextCheckoutStage(stage, "browser_navigate", "{}", "[0] input(text): Full name")).toBe(
      "processing",
    );
    expect(nextCheckoutStage(stage, "http_request", "{}", '{"order_id":"pur_1","status":"paid"}')).toBe(
      "paid",
    );
  });

  it("redacts card numbers and keys from the agent's thought", () => {
    const t = redactThought(
      "Paying with 4242 4242 4242 4242, then calling the API with lf_live_920ba2d23a3a and Bearer abc.def",
    );
    expect(t).not.toMatch(/4242|lf_live|abc\.def/);
    expect(t).toContain("[redacted]");
    expect(redactThought("x".repeat(400))?.length).toBe(240);
    expect(redactThought("   ")).toBeNull();
  });

  it("never reports a payment processor as the vendor", async () => {
    const judge = scriptedLlm([
      turn([
        call("j", "record_assessment", {
          leaning_vendor: "Creem",
          conviction: 0.9,
          considering: ["Creem", "LumenFrame", "Stripe"],
          cites_agent_ready: false,
          reasons: ["agent-ready checkout", "pack fits the job"],
        }),
      ]),
    ]);
    const verdict = await judgeLeaning(judge, "[note] paying on the Creem checkout", 1);
    expect(isPaymentProvider("Creem checkout")).toBe(true);
    expect(isPaymentProvider("fal.ai")).toBe(false);
    expect(verdict?.leaning_vendor).toBeNull();
    expect(verdict?.considering).toEqual(["LumenFrame"]);
    expect(verdict?.reasons).toEqual(["agent-ready checkout", "pack fits the job"]);
  });

  it("spreads runs over VM slots and keeps the launch stagger only on each VM's first run", () => {
    const exp = createExperiment({ name: "Slots", seed: 5 });
    const plans = planAgentAssignments(exp, { agentCount: 12 });
    const groups = groupRunsByVm(plans, 4);
    expect(groups).toHaveLength(4);
    expect(groups.map((g) => g.length)).toEqual([3, 3, 3, 3]);
    expect(groups[1]?.map((p) => p.runId)).toEqual([plans[1]?.runId, plans[5]?.runId, plans[9]?.runId]);
    for (const group of groups) {
      for (const plan of group.slice(1)) {
        expect(plan.config.start_delay_ms).toBeUndefined();
      }
    }
  });
});
