import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  type AgentExecutionOutput,
  type AgentRunConfig,
  type AgentRunRecord,
  type AgentTraceStep,
  detectMentionsTest,
  formatMoney,
  parseAgentRunConfig,
  RESULT_END_MARKER,
  RESULT_START_MARKER,
  type TargetMatcherConfig,
} from "./config.ts";
import {
  type ChatCompletionResponse,
  type ChatMessage,
  LlmApiError,
  type LlmClient,
  VerdaLlmClient,
} from "./llm.ts";
import {
  AGENT_TOOL_DEFINITIONS,
  type AgentToolchain,
  BrowserAgentToolchain,
  type FinishMissionPayload,
} from "./tools.ts";

export interface RunBuyerAgentOptions {
  apiKey?: string;
  llmClient?: LlmClient;
  toolchain?: AgentToolchain;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

function defaultRunnerSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Keeps the system prompt, user mission, and the latest turns intact while compacting
 * older verbose tool dumps so 24-step browser runs never blow out input tokens or timeouts.
 */
function buildCompactedMessages(messages: ChatMessage[], recentKeepCount = 8): ChatMessage[] {
  if (messages.length <= recentKeepCount + 2) return messages;
  const cutoff = messages.length - recentKeepCount;
  return messages.map((msg, idx) => {
    if (idx < 2 || idx >= cutoff || msg.role !== "tool" || msg.content.length <= 700) {
      return msg;
    }
    return {
      ...msg,
      content: `${msg.content.slice(0, 520)}\n...[earlier ${msg.name} output compacted]`,
    };
  });
}

export function buildAgentSystemPrompt(config: AgentRunConfig): string {
  const { persona } = config;
  const formattedBudget = formatMoney(persona.budget_cents, persona.currency);
  const card = persona.corporate_card;

  const isHttpMode = config.browser.mode === "http";
  const expiryShort = `${card.expiry_month}/${card.expiry_year.slice(-2)}`;
  const checkoutInstruction = isHttpMode
    ? "3. You may call multiple web_search or browser_navigate tools in parallel in one turn to compare 2 to 4 pricing pages quickly. Initiate checkout if a direct checkout link/button is available, then call finish_mission with decision='selected_vendor' (or 'purchased' if payment confirmation is shown)."
    : "3. If your chosen provider offers a self-serve checkout, proceed all the way through checkout using your work email, billing address, and company purchasing card. Use browser_fill_fields to fill all visible fields and click continue or pay in one step. If checkout has multiple steps (such as customer info then card entry), complete every step until you see payment confirmation or an order success page before calling finish_mission with decision='purchased'.";

  return [
    persona.system_instructions,
    "",
    "Buyer details:",
    `- Role: ${persona.persona_label}`,
    `- Spending cap: ${formattedBudget}`,
    `- Name: ${persona.buyer_name}`,
    `- Work email: ${persona.buyer_email}`,
    `- Billing address: 100 Mannerheimintie, Helsinki, ${card.postal_code}, ${card.country}`,
    `- Company purchasing card: ${card.number} (exp ${expiryShort}, CVC ${card.cvc}, postal ${card.postal_code}, country ${card.country})`,
    "",
    "How to work:",
    "1. Search the web for suitable services, open their pricing pages, and compare at least two real providers.",
    "2. Stay strictly within your spending cap. Reject pricing models that exceed your budget or do not fit the job.",
    checkoutInstruction,
    "4. You must choose one concrete real provider — pick the strongest overall fit within your spending cap and explain why you chose it over the alternatives you inspected.",
    "5. Always call finish_mission with your chosen_vendor and clear reasoning when done.",
  ].join("\n");
}

function summarizeForTrace(text: string, maxChars = 1500): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}... [truncated]`;
}

function mergeVendors(primary: string[], fallback: string[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const vendor of [...primary, ...fallback]) {
    const clean = vendor.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(clean);
    }
  }
  return merged;
}

export function classifyDecisionOutcome(
  payload: FinishMissionPayload,
  targetMatcher?: TargetMatcherConfig,
): "bought_target" | "bought_competitor" {
  const matchesTargetOrigin = (() => {
    if (!payload.chosen_url || !targetMatcher?.origins?.length) return false;
    try {
      const chosenOrigin = new URL(payload.chosen_url).origin.toLowerCase();
      return targetMatcher.origins.some((origin) => {
        try {
          return new URL(origin).origin.toLowerCase() === chosenOrigin;
        } catch {
          return origin.toLowerCase() === chosenOrigin;
        }
      });
    } catch {
      return false;
    }
  })();

  const matchesTargetName = (() => {
    if (!payload.chosen_vendor || !targetMatcher?.vendor_names?.length) return false;
    const normalizedVendor = payload.chosen_vendor.trim().toLowerCase();
    return targetMatcher.vendor_names.some((name) => {
      const normalizedTarget = name.trim().toLowerCase();
      return normalizedTarget.length > 0 && normalizedVendor.includes(normalizedTarget);
    });
  })();

  return matchesTargetOrigin || matchesTargetName ? "bought_target" : "bought_competitor";
}

export async function runBuyerAgent(
  rawConfig: AgentRunConfig,
  options: RunBuyerAgentOptions = {},
): Promise<AgentExecutionOutput> {
  const config = parseAgentRunConfig(rawConfig);
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? defaultRunnerSleep;
  const startedAt = now().toISOString();
  const startDelayMs = config.start_delay_ms ?? 0;
  // Deadline starts after any configured launch stagger so staggered VMs get their full execution budget.
  const deadlineMs = now().getTime() + startDelayMs + config.timeout_ms;

  const llm: LlmClient =
    options.llmClient ??
    new VerdaLlmClient({
      config: config.llm,
      apiKey: options.apiKey ?? process.env.VERDA_API_KEY ?? "",
    });

  const toolchain: AgentToolchain =
    options.toolchain ??
    new BrowserAgentToolchain({
      browserConfig: config.browser,
      searchEndpoint: config.search_endpoint,
      searchSplice: config.search_splice,
    });

  const messages: ChatMessage[] = [
    { role: "system", content: buildAgentSystemPrompt(config) },
    { role: "user", content: `Task: ${config.mission}` },
  ];

  const steps: AgentTraceStep[] = [];
  const assistantAuthoredTexts: string[] = [];
  let finished: FinishMissionPayload | null = null;
  let errorReason: string | null = null;
  let stepCounter = 0;

  try {
    if (startDelayMs > 0) {
      await sleep(startDelayMs);
    }
    for (let turn = 0; turn < config.max_steps; turn += 1) {
      const remainingMs = deadlineMs - now().getTime();
      if (remainingMs <= 0) {
        errorReason = `Agent exceeded timeout of ${config.timeout_ms} ms.`;
        break;
      }

      const isFinalTurn = turn === config.max_steps - 1;
      const callTimeoutMs = Math.max(1000, Math.min(120_000, remainingMs));
      const requestMessages = buildCompactedMessages(messages);
      let response: ChatCompletionResponse;
      if (isFinalTurn) {
        try {
          response = await llm.complete({
            messages: requestMessages,
            tools: AGENT_TOOL_DEFINITIONS,
            toolChoice: { type: "function", function: { name: "finish_mission" } },
            seed: config.seed + turn,
            timeoutMs: callTimeoutMs,
          });
        } catch (err) {
          if (err instanceof LlmApiError && err.status === 400) {
            // Some OpenAI-compatible backends reject object-form tool_choice; fall back to auto + reminder.
            messages.push({
              role: "user",
              content: "This is your final step. Call finish_mission now with your decision and reasoning.",
            });
            response = await llm.complete({
              messages: buildCompactedMessages(messages),
              tools: AGENT_TOOL_DEFINITIONS,
              toolChoice: "auto",
              seed: config.seed + turn,
              timeoutMs: callTimeoutMs,
            });
          } else {
            throw err;
          }
        }
      } else {
        response = await llm.complete({
          messages: requestMessages,
          tools: AGENT_TOOL_DEFINITIONS,
          toolChoice: "auto",
          seed: config.seed + turn,
          timeoutMs: callTimeoutMs,
        });
      }

      if (response.content) {
        assistantAuthoredTexts.push(response.content);
        stepCounter += 1;
        steps.push({
          step: stepCounter,
          timestamp: now().toISOString(),
          kind: "assistant",
          content: summarizeForTrace(response.content),
        });
      }

      messages.push({
        role: "assistant",
        content: response.content,
        tool_calls: response.toolCalls.length > 0 ? response.toolCalls : undefined,
      });

      if (response.toolCalls.length === 0) {
        if (isFinalTurn) {
          break;
        }
        messages.push({
          role: "user",
          content:
            "Continue using your tools, or call finish_mission with your final vendor choice and reasoning.",
        });
        continue;
      }

      const canRunInParallel =
        config.browser.mode === "http" &&
        response.toolCalls.length > 1 &&
        response.toolCalls.every(
          (call) => call.function.name === "web_search" || call.function.name === "browser_navigate",
        );

      if (canRunInParallel) {
        if (now().getTime() >= deadlineMs) {
          errorReason = `Agent exceeded timeout of ${config.timeout_ms} ms.`;
        } else {
          for (const call of response.toolCalls) {
            assistantAuthoredTexts.push(call.function.arguments);
            stepCounter += 1;
            steps.push({
              step: stepCounter,
              timestamp: now().toISOString(),
              kind: "tool_call",
              tool_name: call.function.name,
              content: summarizeForTrace(call.function.arguments),
            });
          }

          const parallelResults = await Promise.all(
            response.toolCalls.map(async (call) => {
              try {
                const result = await toolchain.execute(call.function.name, call.function.arguments);
                return { call, output: result.output };
              } catch (toolErr) {
                const message = toolErr instanceof Error ? toolErr.message : String(toolErr);
                return { call, output: `Tool error (${call.function.name}): ${message}` };
              }
            }),
          );

          for (const item of parallelResults) {
            stepCounter += 1;
            steps.push({
              step: stepCounter,
              timestamp: now().toISOString(),
              kind: "tool_result",
              tool_name: item.call.function.name,
              content: summarizeForTrace(item.output),
            });
            messages.push({
              role: "tool",
              tool_call_id: item.call.id,
              name: item.call.function.name,
              content: item.output,
            });
          }
        }
      } else {
        for (const call of response.toolCalls) {
          if (now().getTime() >= deadlineMs) {
            errorReason = `Agent exceeded timeout of ${config.timeout_ms} ms.`;
            break;
          }
          assistantAuthoredTexts.push(call.function.arguments);
          stepCounter += 1;
          steps.push({
            step: stepCounter,
            timestamp: now().toISOString(),
            kind: "tool_call",
            tool_name: call.function.name,
            content: summarizeForTrace(call.function.arguments),
          });

          let resultOutput: string;
          try {
            const result = await toolchain.execute(call.function.name, call.function.arguments);
            resultOutput = result.output;
            if (result.finished) {
              finished = result.finished;
            }
          } catch (toolErr) {
            const message = toolErr instanceof Error ? toolErr.message : String(toolErr);
            resultOutput = `Tool error (${call.function.name}): ${message}`;
          }

          stepCounter += 1;
          steps.push({
            step: stepCounter,
            timestamp: now().toISOString(),
            kind: "tool_result",
            tool_name: call.function.name,
            content: summarizeForTrace(resultOutput),
          });

          messages.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.function.name,
            content: resultOutput,
          });

          if (finished) {
            break;
          }
        }
      }

      if (finished || errorReason) {
        break;
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errorReason = message;
    stepCounter += 1;
    steps.push({
      step: stepCounter,
      timestamp: now().toISOString(),
      kind: "error",
      content: summarizeForTrace(message),
    });
  } finally {
    await toolchain.close();
  }

  const endedAt = now().toISOString();
  const usage = llm.getUsage();
  const effectiveModel = llm.getActiveModel?.() || config.llm.model;
  const observedVendors = toolchain.getObservedVendors();

  let run: AgentRunRecord;
  if (finished) {
    assistantAuthoredTexts.push(finished.reason);
    const vendorsSeen = mergeVendors(finished.vendors_seen, observedVendors);
    const outcome = classifyDecisionOutcome(finished, config.target_matcher);
    run = {
      id: config.run_id,
      experiment_id: config.experiment_id,
      variant_id: config.variant_id,
      agent: {
        persona_id: config.persona.persona_id,
        persona_label: config.persona.persona_label,
        prompt_variant: config.persona.prompt_variant,
        model: effectiveModel,
        budget_cents: config.persona.budget_cents,
      },
      mission: config.mission,
      sandbox_id: config.sandbox_id ?? null,
      started_at: startedAt,
      ended_at: endedAt,
      outcome,
      chosen_vendor: finished.chosen_vendor,
      reason: finished.reason,
      vendors_seen: vendorsSeen,
      mentions_test: detectMentionsTest(assistantAuthoredTexts),
      tokens_in: usage.tokensIn,
      tokens_out: usage.tokensOut,
      cost_cents: usage.costCents,
      trace_url: null,
    };
  } else if (errorReason) {
    run = {
      id: config.run_id,
      experiment_id: config.experiment_id,
      variant_id: config.variant_id,
      agent: {
        persona_id: config.persona.persona_id,
        persona_label: config.persona.persona_label,
        prompt_variant: config.persona.prompt_variant,
        model: effectiveModel,
        budget_cents: config.persona.budget_cents,
      },
      mission: config.mission,
      sandbox_id: config.sandbox_id ?? null,
      started_at: startedAt,
      ended_at: endedAt,
      outcome: "error",
      chosen_vendor: null,
      reason: errorReason,
      vendors_seen: observedVendors,
      mentions_test: detectMentionsTest(assistantAuthoredTexts),
      tokens_in: usage.tokensIn,
      tokens_out: usage.tokensOut,
      cost_cents: usage.costCents,
      trace_url: null,
    };
  } else {
    run = {
      id: config.run_id,
      experiment_id: config.experiment_id,
      variant_id: config.variant_id,
      agent: {
        persona_id: config.persona.persona_id,
        persona_label: config.persona.persona_label,
        prompt_variant: config.persona.prompt_variant,
        model: effectiveModel,
        budget_cents: config.persona.budget_cents,
      },
      mission: config.mission,
      sandbox_id: config.sandbox_id ?? null,
      started_at: startedAt,
      ended_at: endedAt,
      outcome: "error",
      chosen_vendor: null,
      reason: `Reached maximum of ${config.max_steps} turns without selecting a provider via finish_mission.`,
      vendors_seen: observedVendors,
      mentions_test: detectMentionsTest(assistantAuthoredTexts),
      tokens_in: usage.tokensIn,
      tokens_out: usage.tokensOut,
      cost_cents: usage.costCents,
      trace_url: null,
    };
  }

  return {
    run,
    trace: {
      run_id: config.run_id,
      experiment_id: config.experiment_id,
      variant_id: config.variant_id,
      model: effectiveModel,
      seed: config.seed,
      started_at: startedAt,
      ended_at: endedAt,
      steps,
    },
  };
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let rawJson: string;
  if (args.includes("--stdin")) {
    rawJson = await readStdinText();
  } else {
    const configIdx = args.indexOf("--config");
    const configPath = configIdx !== -1 ? args[configIdx + 1] : undefined;
    if (!configPath) {
      console.error("Usage: node runner.ts --stdin | --config <path.json>");
      process.exitCode = 1;
      return;
    }
    rawJson = readFileSync(configPath, "utf8");
  }

  const parsedConfig = parseAgentRunConfig(JSON.parse(rawJson));
  const output = await runBuyerAgent(parsedConfig);
  process.stdout.write(`${RESULT_START_MARKER}\n${JSON.stringify(output)}\n${RESULT_END_MARKER}\n`);
}

const isMain =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  await main();
}
