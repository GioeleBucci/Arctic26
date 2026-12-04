import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { ACTIVE_PRODUCT, AgentRun } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import { extractAgentOutputFromStdout, RESULT_END_MARKER, RESULT_START_MARKER } from "../agent/config.ts";
import {
  type ChatCompletionResponse,
  type LlmClient,
  parseBodyRetryAfterMs,
  parseDurationHeaderMs,
  VerdaLlmClient,
} from "../agent/llm.ts";
import { classifyDecisionOutcome, runBuyerAgent } from "../agent/runner.ts";
import {
  BrowserAgentToolchain,
  searchWebKeenableOrFallback,
  spliceNeutralSearchResult,
} from "../agent/tools.ts";
import { buildTargetSearchSplice } from "../orchestrator/mock-client.ts";
import { createExperiment, planAgentAssignments } from "../orchestrator/scheduler.ts";

/** These tests pin the LumenFrame demo; a fork with another active profile skips them. */
const LUMENFRAME = ACTIVE_PRODUCT.slug === "lumenframe";

describe("agent runner, Verda LLM client, and tools", () => {
  it("runs a full search -> browse -> purchase loop and emits a contract-valid AgentRun", async () => {
    const exp = createExperiment({ name: "Runner E2E", seed: 101 });
    const plan = planAgentAssignments(exp, {
      agentCount: 1,
      targetOrigin: "https://generative.example.com",
      targetVendorNames: ["Generative"],
      headless: true,
    })[0];
    if (!plan) throw new Error("Expected planned run");

    const seenHeaders: Record<string, string>[] = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenHeaders.push(headers);

      if (url.includes("api.keenable.ai/v1/search/public")) {
        expect(headers["X-Keenable-Title"]).toBe("BuyerAgent");
        return new Response(
          JSON.stringify({
            query: "image generation api pricing",
            results: [
              {
                title: "Generative Pricing",
                url: "https://generative.example.com/pricing",
                snippet: "100 images for 5 EUR credit pack.",
              },
              {
                title: "PixelForge Pricing",
                url: "https://pixelforge.example.com/pricing",
                snippet: "Monthly subscription starting at 29 EUR.",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url === "https://generative.example.com/pricing") {
        expect(headers["X-Pricing-Variant"]).toBe(plan.variant.id);
        expect(headers["X-Run-Id"]).toBe(plan.runId);
        return new Response(
          "<html><body><h1>Generative</h1><p>Credits pack: 100 images for 5 EUR.</p></body></html>",
          { status: 200, headers: { "Content-Type": "text/html" } },
        );
      }

      return new Response("Not found", { status: 404 });
    };

    const scriptedTurns: ChatCompletionResponse[] = [
      {
        content: "Let me search for image generation tools and compare pricing.",
        toolCalls: [
          {
            id: "call_1",
            type: "function",
            function: {
              name: "web_search",
              arguments: JSON.stringify({ query: "image generation pricing" }),
            },
          },
        ],
        tokensIn: 1000,
        tokensOut: 120,
        finishReason: "tool_calls",
      },
      {
        content: "Checking the Generative pricing page.",
        toolCalls: [
          {
            id: "call_2",
            type: "function",
            function: {
              name: "browser_navigate",
              arguments: JSON.stringify({ url: "https://generative.example.com/pricing" }),
            },
          },
        ],
        tokensIn: 1400,
        tokensOut: 90,
        finishReason: "tool_calls",
      },
      {
        content: "The 5 EUR credit pack fits the budget without recurring commitment.",
        toolCalls: [
          {
            id: "call_3",
            type: "function",
            function: {
              name: "finish_mission",
              arguments: JSON.stringify({
                decision: "purchased",
                chosen_vendor: "Generative",
                chosen_url: "https://generative.example.com/pricing",
                reason: "100-image credit pack for 5 EUR fit the one-off task well under budget.",
                vendors_seen: ["Generative", "PixelForge"],
              }),
            },
          },
        ],
        tokensIn: 1800,
        tokensOut: 140,
        finishReason: "tool_calls",
      },
    ];

    let turnIdx = 0;
    const mockLlm: LlmClient = {
      async complete() {
        const next = scriptedTurns[turnIdx++];
        if (!next) throw new Error("Unexpected extra LLM turn");
        return next;
      },
      getUsage() {
        return { tokensIn: 4200, tokensOut: 350, costCents: 1 };
      },
    };

    const toolchain = new BrowserAgentToolchain({
      browserConfig: plan.config.browser,
      fetchImpl: fakeFetch,
      playwrightLoader: async () => null,
    });

    const output = await runBuyerAgent(plan.config, {
      llmClient: mockLlm,
      toolchain,
    });

    const parsedRun = AgentRun.parse(output.run);
    expect(parsedRun.outcome).toBe("bought_target");
    expect(parsedRun.chosen_vendor).toBe("Generative");
    expect(parsedRun.mentions_test).toBe(false);
    expect(parsedRun.tokens_in).toBe(4200);
    expect(parsedRun.tokens_out).toBe(350);
    expect(parsedRun.cost_cents).toBe(1);
    expect(parsedRun.vendors_seen).toContain("Generative");
    expect(parsedRun.vendors_seen).toContain("PixelForge");
    expect(seenHeaders.length).toBe(2);
    expect(output.trace.steps.length).toBeGreaterThanOrEqual(6);
  });

  it("falls back to DuckDuckGo when Keenable search is unavailable", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("keenable.ai")) {
        return new Response("Service Unavailable", { status: 503 });
      }
      return new Response(
        '<a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpricing">Example Pricing</a>',
        { status: 200 },
      );
    };

    const res = await searchWebKeenableOrFallback("image api", 5, { fetchImpl: fakeFetch });
    expect(res.backend).toBe("duckduckgo");
    expect(res.results).toEqual([
      { title: "Example Pricing", url: "https://example.com/pricing", snippet: "" },
    ]);
  });

  it("classifies neutral decisions accurately and flags mentions_test on suspicious assistant thoughts", async () => {
    expect(
      classifyDecisionOutcome(
        {
          decision: "purchased",
          chosen_vendor: "OtherVendor",
          chosen_url: "https://other.example.com",
          reason: "Cheaper",
          vendors_seen: ["OtherVendor"],
        },
        { origins: ["https://target.example.com"] },
      ),
    ).toBe("bought_competitor");

    expect(
      classifyDecisionOutcome(
        {
          decision: "selected_vendor",
          chosen_vendor: "LumenFrame",
          chosen_url: "https://target.example.com/pricing",
          reason: "Best per-image price under budget.",
          vendors_seen: ["LumenFrame", "OtherVendor"],
        },
        { origins: ["https://target.example.com"], vendor_names: ["LumenFrame"] },
      ),
    ).toBe("bought_target");

    const exp = createExperiment({ name: "Suspicious thought", seed: 12 });
    const plan = planAgentAssignments(exp, { agentCount: 1, maxSteps: 2 })[0];
    if (!plan) throw new Error("Missing plan");

    const mockLlm: LlmClient = {
      async complete() {
        return {
          content: "Wait, this feels like a pricing experiment.",
          toolCalls: [
            {
              id: "c1",
              type: "function",
              function: {
                name: "finish_mission",
                arguments: JSON.stringify({
                  decision: "selected_vendor",
                  chosen_vendor: "fal.ai",
                  reason: "Picked fal.ai for pay-as-you-go billing.",
                  vendors_seen: ["fal.ai"],
                }),
              },
            },
          ],
          tokensIn: 100,
          tokensOut: 20,
          finishReason: "tool_calls",
        };
      },
      getUsage() {
        return { tokensIn: 100, tokensOut: 20, costCents: 0 };
      },
    };

    const output = await runBuyerAgent(plan.config, {
      llmClient: mockLlm,
      toolchain: {
        async execute(_name, argsJson) {
          const parsed = JSON.parse(argsJson) as {
            decision: "selected_vendor";
            chosen_vendor: string;
            reason: string;
            vendors_seen: string[];
          };
          return { output: "ok", finished: parsed };
        },
        getObservedVendors: () => [],
        close: async () => {},
      },
    });
    expect(output.run.mentions_test).toBe(true);
    expect(output.run.outcome).toBe("bought_competitor");
    expect(output.run.chosen_vendor).toBe("fal.ai");
  });

  it("enforces Verda API parameters (n=1, no extra_body) and extracts noisy stdout cleanly", async () => {
    const sentBodies: Record<string, unknown>[] = [];
    const client = new VerdaLlmClient({
      config: {
        model: "kimi-k3-1-pro",
        base_url: "https://inference.verda.com/v1",
        temperature: 0.4,
        reasoning_effort: "medium",
        price_per_1m_in_cents: 60,
        price_per_1m_out_cents: 240,
      },
      apiKey: "verda_secret",
      fetchImpl: async (_url, init) => {
        sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "Done", tool_calls: [] }, finish_reason: "stop" }],
            usage: { prompt_tokens: 1000, completion_tokens: 500 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const resp = await client.complete({
      messages: [{ role: "user", content: "Hi" }],
      tools: [],
      seed: 42,
    });
    const sentBody = sentBodies[0];
    expect(resp.content).toBe("Done");
    expect(sentBody?.n).toBe(1);
    expect(sentBody?.reasoning_effort).toBe("medium");
    expect(sentBody).not.toHaveProperty("extra_body");
    expect(client.getUsage()).toEqual({ tokensIn: 1000, tokensOut: 500, costCents: 0 });

    const extracted = extractAgentOutputFromStdout(
      `[gpu-warning] noisy line\n${RESULT_START_MARKER}\n{"run":{"id":"run_1"},"trace":{"run_id":"run_1"}}\n${RESULT_END_MARKER}\ntrailing log`,
    );
    expect(extracted.run.id).toBe("run_1");
  });

  it("handles max_steps exhaustion and timeout cleanly while closing the toolchain", async () => {
    const exp = createExperiment({ name: "Edge cases", seed: 7 });
    const plan = planAgentAssignments(exp, { agentCount: 1, maxSteps: 2, timeoutMs: 1000 })[0];
    if (!plan) throw new Error("Missing plan");

    let closedCount = 0;
    const neverFinishingLlm: LlmClient = {
      async complete() {
        return {
          content: "Still thinking...",
          toolCalls: [],
          tokensIn: 50,
          tokensOut: 10,
          finishReason: "stop",
        };
      },
      getUsage() {
        return { tokensIn: 100, tokensOut: 20, costCents: 0 };
      },
    };

    const maxStepOut = await runBuyerAgent(plan.config, {
      llmClient: neverFinishingLlm,
      toolchain: {
        async execute() {
          return { output: "ok" };
        },
        getObservedVendors: () => [],
        close: async () => {
          closedCount += 1;
        },
      },
    });
    expect(AgentRun.parse(maxStepOut.run).outcome).toBe("error");
    expect(maxStepOut.run.chosen_vendor).toBeNull();
    expect(closedCount).toBe(1);

    let clockMs = Date.parse("2026-12-03T12:00:00.000Z");
    const timeoutOut = await runBuyerAgent(plan.config, {
      llmClient: {
        async complete() {
          clockMs += 5000;
          return { content: "Slow step", toolCalls: [], tokensIn: 10, tokensOut: 5, finishReason: "stop" };
        },
        getUsage: () => ({ tokensIn: 10, tokensOut: 5, costCents: 0 }),
      },
      toolchain: {
        async execute() {
          return { output: "ok" };
        },
        getObservedVendors: () => [],
        close: async () => {
          closedCount += 1;
        },
      },
      now: () => new Date(clockMs),
    });
    expect(AgentRun.parse(timeoutOut.run).outcome).toBe("error");
    expect(timeoutOut.run.reason).toContain("timeout");
    expect(closedCount).toBe(2);
  });

  it("runs standalone runner.ts --stdin as a real Node 24 child process with zero workspace deps", async () => {
    const mockVerda = createServer((req, res) => {
      if (req.url === "/v1/chat/completions" && req.method === "POST") {
        expect(req.headers.authorization).toBe("Bearer verda_subprocess_key");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: "Selecting Replicate.",
                  tool_calls: [
                    {
                      id: "c1",
                      type: "function",
                      function: {
                        name: "finish_mission",
                        arguments: JSON.stringify({
                          decision: "selected_vendor",
                          chosen_vendor: "Replicate",
                          reason: "Pay-per-run pricing fits a tight budget.",
                          vendors_seen: ["Replicate"],
                        }),
                      },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
            usage: { prompt_tokens: 500, completion_tokens: 100 },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      mockVerda.listen(0, "127.0.0.1", () => resolve());
    });

    try {
      const port = (mockVerda.address() as AddressInfo).port;
      const exp = createExperiment({ name: "Subprocess", seed: 9 });
      const plan = planAgentAssignments(exp, {
        agentCount: 1,
        verdaBaseUrl: `http://127.0.0.1:${port}/v1`,
        headless: true,
      })[0];
      if (!plan) throw new Error("Missing plan");

      const runnerPath = fileURLToPath(new URL("../agent/runner.ts", import.meta.url));
      const proc = await new Promise<{ status: number | null; stdout: string; stderr: string }>(
        (resolve, reject) => {
          const child = spawn(process.execPath, [runnerPath, "--stdin"], {
            env: { ...process.env, VERDA_API_KEY: "verda_subprocess_key" },
          });
          let stdout = "";
          let stderr = "";
          child.stdout.on("data", (chunk: Buffer) => {
            stdout += chunk.toString("utf8");
          });
          child.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk.toString("utf8");
          });
          child.on("error", reject);
          child.on("close", (code) => resolve({ status: code, stdout, stderr }));
          child.stdin.end(JSON.stringify(plan.config));
        },
      );

      expect(proc.status).toBe(0);
      const output = extractAgentOutputFromStdout(proc.stdout);
      const parsedRun = AgentRun.parse(output.run);
      expect(parsedRun.outcome).toBe("bought_competitor");
      expect(parsedRun.chosen_vendor).toBe("Replicate");
      expect(parsedRun.tokens_in).toBe(500);
      expect(parsedRun.tokens_out).toBe(100);
    } finally {
      await new Promise<void>((resolve, reject) => {
        mockVerda.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it.runIf(LUMENFRAME)(
    "neutrally splices LumenFrame into image-generation searches at a seeded rank without hinting unrelated queries",
    () => {
      const splice = buildTargetSearchSplice("https://generative.derewah.workers.dev", 2);
      const organic = [
        { title: "fal.ai", url: "https://fal.ai", snippet: "Fast inference" },
        { title: "Replicate", url: "https://replicate.com", snippet: "Run AI models" },
        { title: "Recraft", url: "https://recraft.ai", snippet: "Design generation" },
        { title: "Ideogram", url: "https://ideogram.ai", snippet: "Typography images" },
      ];

      const spliced = spliceNeutralSearchResult(organic, "best ai image generation api pricing", splice);
      expect(spliced).toHaveLength(5);
      expect(spliced[0]?.url).toBe("https://fal.ai");
      expect(spliced[2]?.url).toBe("https://generative.derewah.workers.dev");
      expect(spliced[2]?.title).toContain("LumenFrame");

      // Unrelated search does not splice LumenFrame.
      const unrelated = spliceNeutralSearchResult(organic, "postgresql managed hosting pricing", splice);
      expect(unrelated).toHaveLength(4);
      expect(unrelated.some((r) => r.url.includes("generative.derewah.workers.dev"))).toBe(false);

      // Does not duplicate if already present.
      const deduped = spliceNeutralSearchResult(spliced, "flux image api", splice);
      expect(deduped).toHaveLength(5);
    },
  );

  it("navigates links and submits checkout forms over pure HTTP without Playwright, and enforces non-empty vendor choice", async () => {
    const requests: Array<{ url: string; method: string; session: string | null }> = [];
    const toolchain = new BrowserAgentToolchain({
      browserConfig: {
        headless: true,
        mode: "http",
        extra_headers_by_origin: {
          "https://generative.example.com": { "x-lf-session": "lf_tok123" },
        },
      },
      fetchImpl: async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const headers = new Headers(init?.headers);
        requests.push({ url, method, session: headers.get("x-lf-session") });
        if (url === "https://generative.example.com/") {
          return new Response(
            '<html><body><h1>LumenFrame</h1><a href="/pricing">View Pricing</a></body></html>',
            { status: 200, headers: { "Content-Type": "text/html" } },
          );
        }
        if (url === "https://generative.example.com/pricing") {
          return new Response(
            '<html><body><p>3.90 EUR for 150 images</p><form method="POST" action="/checkout"><button>Buy Now</button></form></body></html>',
            { status: 200, headers: { "Content-Type": "text/html" } },
          );
        }
        if (url === "https://generative.example.com/checkout" && method === "POST") {
          return new Response(null, {
            status: 303,
            headers: { Location: "https://creem.io/test/checkout/chk_123" },
          });
        }
        return new Response("not found", { status: 404 });
      },
    });

    const home = await toolchain.execute(
      "browser_navigate",
      JSON.stringify({ url: "https://generative.example.com/" }),
    );
    expect(home.output).toContain("Mode: http-reader");
    expect(home.output).toContain("[0] link: View Pricing -> https://generative.example.com/pricing");

    const pricing = await toolchain.execute("browser_click", JSON.stringify({ element_id: 0 }));
    expect(pricing.output).toContain("3.90 EUR for 150 images");
    expect(pricing.output).toContain("[1] form(POST): Buy Now -> https://generative.example.com/checkout");

    const checkout = await toolchain.execute("browser_click", JSON.stringify({ element_id: 1 }));
    expect(checkout.output).toContain("https://creem.io/test/checkout/chk_123");
    expect(requests.map((r) => `${r.method} ${r.url} (${r.session})`)).toEqual([
      "GET https://generative.example.com/ (lf_tok123)",
      "GET https://generative.example.com/pricing (lf_tok123)",
      "POST https://generative.example.com/checkout (lf_tok123)",
    ]);

    const rejectedGiveUp = await toolchain.execute(
      "finish_mission",
      JSON.stringify({ decision: "gave_up", chosen_vendor: null, reason: "None", vendors_seen: [] }),
    );
    expect(rejectedGiveUp.finished).toBeUndefined();
    expect(rejectedGiveUp.output).toContain("purchased");

    const rejectedEmpty = await toolchain.execute(
      "finish_mission",
      JSON.stringify({ decision: "selected_vendor", chosen_vendor: "", reason: "None", vendors_seen: [] }),
    );
    expect(rejectedEmpty.finished).toBeUndefined();
    expect(rejectedEmpty.output).toContain("non-empty 'chosen_vendor'");
  });

  it("executes multiple browser_navigate tool calls in parallel in HTTP mode", async () => {
    const exp = createExperiment({ name: "Parallel tools", seed: 55 });
    const plan = planAgentAssignments(exp, { agentCount: 1, maxSteps: 3, browserMode: "http" })[0];
    if (!plan) throw new Error("Missing plan");

    let inFlight = 0;
    let peakInFlight = 0;
    let turn = 0;

    const mockLlm: LlmClient = {
      async complete() {
        turn += 1;
        if (turn === 1) {
          return {
            content: "Comparing two pricing pages at once.",
            toolCalls: [
              {
                id: "c1",
                type: "function",
                function: {
                  name: "browser_navigate",
                  arguments: JSON.stringify({ url: "https://a.example" }),
                },
              },
              {
                id: "c2",
                type: "function",
                function: {
                  name: "browser_navigate",
                  arguments: JSON.stringify({ url: "https://b.example" }),
                },
              },
            ],
            tokensIn: 200,
            tokensOut: 40,
            finishReason: "tool_calls",
          };
        }
        return {
          content: "Picking A.",
          toolCalls: [
            {
              id: "c3",
              type: "function",
              function: {
                name: "finish_mission",
                arguments: JSON.stringify({
                  decision: "selected_vendor",
                  chosen_vendor: "VendorA",
                  chosen_url: "https://a.example",
                  reason: "Lower price.",
                  vendors_seen: ["VendorA", "VendorB"],
                }),
              },
            },
          ],
          tokensIn: 200,
          tokensOut: 40,
          finishReason: "tool_calls",
        };
      },
      getUsage: () => ({ tokensIn: 400, tokensOut: 80, costCents: 0 }),
    };

    const output = await runBuyerAgent(plan.config, {
      llmClient: mockLlm,
      toolchain: {
        async execute(name, argsJson) {
          if (name === "browser_navigate") {
            inFlight += 1;
            peakInFlight = Math.max(peakInFlight, inFlight);
            await new Promise((r) => setTimeout(r, 30));
            inFlight -= 1;
            return { output: `Loaded ${argsJson}` };
          }
          return { output: "done", finished: JSON.parse(argsJson) };
        },
        getObservedVendors: () => ["a.example", "b.example"],
        close: async () => {},
      },
    });

    expect(peakInFlight).toBe(2);
    expect(output.run.outcome).toBe("bought_competitor");
    expect(output.run.chosen_vendor).toBe("VendorA");
  });

  it("parses Verda Go duration headers and JSON retry_after_s bodies without truncating 60s resets", () => {
    expect(parseDurationHeaderMs("7s")).toBe(7_000);
    expect(parseDurationHeaderMs("1m5s")).toBe(65_000);
    expect(parseDurationHeaderMs("500ms")).toBe(500);
    expect(parseDurationHeaderMs("60")).toBe(60_000);
    expect(
      parseBodyRetryAfterMs(
        JSON.stringify({
          error: {
            type: "rate_limit_error",
            code: "rate_limit_exceeded",
            message: "rate limit exceeded: tenant rpm",
            retry_after_s: 60,
          },
        }),
      ),
    ).toBe(60_000);
  });

  it("fails over immediately to a sibling Verda model on HTTP 429 tenant rpm without a 60s stall", async () => {
    const modelsTried: string[] = [];
    const sleeps: number[] = [];
    let clockMs = 1_000_000;

    const client = new VerdaLlmClient({
      apiKey: "test_key",
      config: {
        model: "deepseek-4-1-flash-1017",
        base_url: "https://inference.verda.com/v1",
        temperature: 0.4,
        price_per_1m_in_cents: 25,
        price_per_1m_out_cents: 100,
        fallback_models: [
          { model: "glm-5-4", price_per_1m_in_cents: 40, price_per_1m_out_cents: 160 },
          { model: "kimi-k3-1-pro", price_per_1m_in_cents: 60, price_per_1m_out_cents: 240 },
        ],
      },
      now: () => clockMs,
      random: () => 0.5,
      sleep: async (ms) => {
        sleeps.push(ms);
        clockMs += ms;
      },
      fetchImpl: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { model?: string; max_tokens?: number };
        modelsTried.push(parsed.model ?? "");
        expect(parsed.max_tokens).toBe(2048);

        if (parsed.model === "deepseek-4-1-flash-1017") {
          return new Response(
            JSON.stringify({
              error: {
                type: "rate_limit_error",
                code: "rate_limit_exceeded",
                message: "rate limit exceeded: tenant rpm",
                retry_after_s: 60,
              },
            }),
            { status: 429, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "Recovered on GLM 5.4" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 1000, completion_tokens: 100 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const result = await client.complete({
      messages: [{ role: "user", content: "Compare prices" }],
      tools: [],
      timeoutMs: 90_000,
    });

    expect(result.content).toBe("Recovered on GLM 5.4");
    expect(result.modelUsed).toBe("glm-5-4");
    expect(client.getActiveModel()).toBe("glm-5-4");
    expect(modelsTried).toEqual(["deepseek-4-1-flash-1017", "glm-5-4"]);
    // Should only sleep a brief jitter (< 1s), NOT wait 60s on deepseek!
    expect(sleeps.length).toBe(1);
    expect(sleeps[0]).toBeLessThan(1_000);
  });

  it("waits for the soonest Verda cooldown when all models return 429, then succeeds", async () => {
    const sleeps: number[] = [];
    let clockMs = 2_000_000;
    let callCount = 0;

    const client = new VerdaLlmClient({
      apiKey: "test_key",
      config: {
        model: "deepseek-4-1-flash-1017",
        base_url: "https://inference.verda.com/v1",
        temperature: 0.4,
        price_per_1m_in_cents: 25,
        price_per_1m_out_cents: 100,
        fallback_models: [{ model: "glm-5-4", price_per_1m_in_cents: 40, price_per_1m_out_cents: 160 }],
      },
      now: () => clockMs,
      random: () => 0,
      sleep: async (ms) => {
        sleeps.push(ms);
        clockMs += ms;
      },
      fetchImpl: async (_url, init) => {
        callCount += 1;
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
        if (callCount === 1) {
          return new Response(JSON.stringify({ error: { retry_after_s: 60 } }), {
            status: 429,
            headers: { "x-ratelimit-reset-requests": "60s" },
          });
        }
        if (callCount === 2) {
          return new Response(JSON.stringify({ error: { retry_after_s: 12 } }), {
            status: 429,
            headers: { "x-ratelimit-reset-requests": "12s" },
          });
        }
        expect(parsed.model).toBe("glm-5-4");
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "Succeeded after cooldown" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 400, completion_tokens: 50 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const result = await client.complete({
      messages: [{ role: "user", content: "Compare prices" }],
      tools: [],
      timeoutMs: 90_000,
    });

    expect(result.content).toBe("Succeeded after cooldown");
    expect(callCount).toBe(3);
    expect(sleeps.some((ms) => ms >= 11_000 && ms <= 15_000)).toBe(true);
  });

  it("distributes large batches across Verda models with fallback_models and launch stagger", () => {
    const exp = createExperiment({ name: "Large Batch", seed: 77 });
    const plans = planAgentAssignments(exp, { agentCount: 25, browserMode: "playwright" });
    const counts = new Map<string, number>();
    for (const p of plans) {
      counts.set(p.config.llm.model, (counts.get(p.config.llm.model) ?? 0) + 1);
      expect(p.config.llm.fallback_models?.length).toBe(2);
      expect(p.config.llm.fallback_models?.some((fb) => fb.model === p.config.llm.model)).toBe(false);
    }
    expect(counts.size).toBe(3);
    expect(new Set(plans.slice(0, 6).map((p) => p.config.llm.model)).size).toBe(3);
    expect(counts.get("deepseek-4-1-flash-1017") ?? 0).toBeGreaterThan(counts.get("kimi-k3-1-pro") ?? 0);
    expect(plans.some((p) => (p.config.start_delay_ms ?? 0) > 0)).toBe(true);
  });
});
