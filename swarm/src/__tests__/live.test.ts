import { AgentLiveState, AgentRun, LiveIngestMessage, signLiveToken } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import { describeToolCall, matchesTarget } from "../agent/live.ts";
import type { ChatCompletionResponse, LlmClient } from "../agent/llm.ts";
import { runBuyerAgent } from "../agent/runner.ts";
import type { AgentToolchain } from "../agent/tools.ts";
import { attachLiveReporting, groupRunsByVm, liveRoomUrl } from "../orchestrator/live.ts";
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
