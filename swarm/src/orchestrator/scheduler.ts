import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AgentRun, Experiment, PricingModel, Variant } from "@arctic/contracts";
import {
  type AgentExecutionOutput,
  type AgentRunConfig,
  type AgentTrace,
  extractAgentOutputFromStdout,
  type TargetMatcherConfig,
} from "../agent/config.ts";
import type { FetchLike } from "../agent/llm.ts";
import { type RunBuyerAgentOptions, runBuyerAgent } from "../agent/runner.ts";
import type { BoatClient, BoatSandbox, BoatVmType } from "../boat/client.ts";
import { attachLiveReporting, type LiveReportingOptions } from "./live.ts";
import {
  buildLumenFrameSearchSplice,
  createMockSession,
  DEFAULT_TARGET_VENDOR_NAME,
  registerMockExperiment,
} from "./mock-client.ts";
import { createPrng, makeContractId } from "./prng.ts";
import {
  buildPersonaSystemInstructions,
  createCorporateCard,
  DEFAULT_MISSIONS,
  DEFAULT_PERSONAS,
  DEFAULT_VERDA_BASE_URL,
  DEFAULT_VERDA_MODELS,
  MASTER_PROMPT_PARAPHRASES,
  makeBuyerEmail,
  type PersonaTemplate,
  type VerdaModelSpec,
} from "./prompts.ts";
import { validateAgentRun, validateExperiment } from "./validate.ts";

export interface VariantDraft {
  id?: string;
  label: string;
  pricing_model: PricingModel;
  price_cents: number;
  currency: string;
  unit: string;
  units_included: number | null;
  billing_period: "month" | "year" | null;
  creem_product_id?: string | null;
}

export interface CreateExperimentInput {
  id?: string;
  name: string;
  seed: number;
  variants?: readonly VariantDraft[];
  parent_experiment_id?: string | null;
  notes?: string;
  created_at?: string;
}

export interface PlannedAgentRun {
  runId: string;
  variant: Variant;
  config: AgentRunConfig;
}

export interface PlanAssignmentsOptions {
  agentCount: number;
  models?: readonly VerdaModelSpec[];
  /** Optional fallback pool appended to each agent's llm.fallback_models for 429 failover. */
  fallbackModelPool?: readonly VerdaModelSpec[];
  personas?: readonly PersonaTemplate[];
  missions?: readonly string[];
  promptVariant?: number;
  budgetCentsOverride?: number;
  verdaBaseUrl?: string;
  maxSteps?: number;
  timeoutMs?: number;
  headless?: boolean;
  browserMode?: "playwright" | "http";
  targetOrigin?: string;
  targetVendorNames?: readonly string[];
  searchEndpoint?: string;
}

export interface RunExperimentOptions extends PlanAssignmentsOptions {
  experiment: Experiment;
  mode: "boat" | "local";
  boatClient?: BoatClient;
  boatSnapshot?: string;
  vmType?: BoatVmType;
  verdaApiKey: string;
  maxConcurrency?: number;
  traceBaseUrl?: string;
  mockAdminKey?: string;
  mockFetchImpl?: FetchLike;
  skipMockRegistration?: boolean;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  onRunComplete?: (run: AgentRun, trace: AgentTrace) => Promise<void> | void;
  localRunnerOptions?: Omit<RunBuyerAgentOptions, "apiKey">;
  /** Publishes live agent state to the realtime server when set. */
  live?: LiveReportingOptions | null;
}

export interface RunExperimentResult {
  experiment: Experiment;
  runs: AgentRun[];
  traces: AgentTrace[];
  cleanupErrors: string[];
}

export const DEFAULT_VARIANT_DRAFTS: readonly VariantDraft[] = [
  {
    id: "var_credits390",
    label: "Credits, 150 images for 3.90 EUR",
    pricing_model: "credits",
    price_cents: 390,
    currency: "EUR",
    unit: "150 images",
    units_included: 150,
    billing_period: null,
    creem_product_id: "prod_1yvWOoXyZHTyzsAomTuRoj",
  },
  {
    id: "var_once190",
    label: "One time, 60 images for 1.90 EUR",
    pricing_model: "one_time",
    price_cents: 190,
    currency: "EUR",
    unit: "60 images",
    units_included: 60,
    billing_period: null,
    creem_product_id: "prod_5m7R9qyIkGN2rbSQHSz4Zy",
  },
  {
    id: "var_sub1200",
    label: "Monthly, 12 EUR, 600 images",
    pricing_model: "subscription",
    price_cents: 1200,
    currency: "EUR",
    unit: "month",
    units_included: 600,
    billing_period: "month",
    creem_product_id: "prod_4evqiHnDVQMnn5l5ymilTA",
  },
  {
    id: "var_usage250",
    label: "Usage, 2.50 EUR per 100 images",
    pricing_model: "usage",
    price_cents: 250,
    currency: "EUR",
    unit: "100 images",
    units_included: 100,
    billing_period: null,
    creem_product_id: "prod_5yNzCho8dXnZLFpTvOsCFl",
  },
];

const AGENT_BUNDLE_FILES = ["config.ts", "llm.ts", "tools.ts", "live.ts", "runner.ts"] as const;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function redactSecret(text: string, secret: string): string {
  if (!secret) return text;
  return text.split(secret).join("[REDACTED]");
}

function loadAgentBundleSources(): Array<{ filename: string; content: string }> {
  return AGENT_BUNDLE_FILES.map((filename) => ({
    filename,
    content: readFileSync(fileURLToPath(new URL(`../agent/${filename}`, import.meta.url).href), "utf8"),
  }));
}

export function createExperiment(input: CreateExperimentInput): Experiment {
  const prng = createPrng(input.seed);
  const experimentId = input.id ?? makeContractId("exp", `${Math.abs(input.seed)}${prng.nextAlnum(6)}`);
  const drafts = input.variants && input.variants.length > 0 ? input.variants : DEFAULT_VARIANT_DRAFTS;

  const seenVariantIds = new Set<string>();
  const variants: Variant[] = drafts.map((draft, idx) => {
    const variantId =
      draft.id ?? makeContractId("var", `${draft.pricing_model}${draft.price_cents}v${idx + 1}`);
    if (seenVariantIds.has(variantId)) {
      throw new Error(`Duplicate variant id '${variantId}' in experiment '${experimentId}'.`);
    }
    seenVariantIds.add(variantId);
    return {
      id: variantId,
      experiment_id: experimentId,
      label: draft.label,
      pricing_model: draft.pricing_model,
      price_cents: draft.price_cents,
      currency: draft.currency,
      unit: draft.unit,
      units_included: draft.units_included,
      billing_period: draft.billing_period,
      creem_product_id: draft.creem_product_id ?? null,
    };
  });

  return validateExperiment({
    id: experimentId,
    name: input.name,
    status: "draft",
    created_at: input.created_at ?? new Date().toISOString(),
    seed: input.seed,
    assignment: "uniform_random",
    variants,
    parent_experiment_id: input.parent_experiment_id ?? null,
    notes: input.notes ?? "Fixed-price variant experiment with uniform random agent assignment.",
  });
}

/**
 * Deterministically plans N independent agent runs from Experiment.seed.
 * Each agent lands on one fixed-price variant uniformly at random (never tailored).
 */
export function planAgentAssignments(
  experiment: Experiment,
  options: PlanAssignmentsOptions,
): PlannedAgentRun[] {
  if (!Number.isInteger(options.agentCount) || options.agentCount <= 0) {
    throw new Error(`agentCount must be a positive integer; received ${String(options.agentCount)}.`);
  }
  const models = options.models && options.models.length > 0 ? options.models : DEFAULT_VERDA_MODELS;
  const fallbackPool =
    options.fallbackModelPool && options.fallbackModelPool.length > 0
      ? options.fallbackModelPool
      : models.length > 1
        ? models
        : DEFAULT_VERDA_MODELS;
  const personas = options.personas && options.personas.length > 0 ? options.personas : DEFAULT_PERSONAS;
  const missions = options.missions && options.missions.length > 0 ? options.missions : DEFAULT_MISSIONS;
  const baseUrl = options.verdaBaseUrl ?? process.env.VERDA_BASE_URL ?? DEFAULT_VERDA_BASE_URL;
  const maxSteps = options.maxSteps ?? 15;
  // A Creem checkout alone takes a buyer about 2 minutes, so browser runs get 9.
  const timeoutMs = options.timeoutMs ?? (options.browserMode === "playwright" ? 540_000 : 240_000);
  const headless = options.headless ?? false;

  // Smooth weighted round-robin (Nginx SWRR) so every small wave interleaves across all
  // independent Verda RPM buckets (e.g. 100:80:40 -> deepseek, glm, kimi, deepseek, glm, ...).
  const modelWeights = models.map((m) => ({
    spec: m,
    weight: Math.max(1, Math.min(6, Math.round((m.rpm_limit ?? 60) / 20))),
    current: 0,
  }));
  const totalWeight = modelWeights.reduce((sum, item) => sum + item.weight, 0);
  const weightedModels: VerdaModelSpec[] = [];
  for (let slot = 0; slot < totalWeight; slot += 1) {
    let best = modelWeights[0];
    for (const item of modelWeights) {
      item.current += item.weight;
      if (!best || item.current > best.current) {
        best = item;
      }
    }
    if (best) {
      best.current -= totalWeight;
      weightedModels.push(best.spec);
    }
  }

  const prng = createPrng(experiment.seed);
  const plans: PlannedAgentRun[] = [];

  let normalizedTargetOrigin: string | undefined;
  if (options.targetOrigin) {
    normalizedTargetOrigin = new URL(options.targetOrigin).origin;
  }

  const vendorNames =
    options.targetVendorNames && options.targetVendorNames.length > 0
      ? [...options.targetVendorNames]
      : normalizedTargetOrigin
        ? [DEFAULT_TARGET_VENDOR_NAME]
        : undefined;

  const targetMatcher: TargetMatcherConfig | undefined =
    normalizedTargetOrigin || vendorNames
      ? {
          origins: normalizedTargetOrigin ? [normalizedTargetOrigin] : undefined,
          vendor_names: vendorNames,
        }
      : undefined;

  for (let i = 0; i < options.agentCount; i += 1) {
    const variant = prng.pick(experiment.variants);
    const persona = prng.pick(personas);
    const sampledPromptVariant = prng.nextInt(MASTER_PROMPT_PARAPHRASES.length);
    const promptVariant =
      options.promptVariant !== undefined
        ? ((Math.floor(options.promptVariant) % MASTER_PROMPT_PARAPHRASES.length) +
            MASTER_PROMPT_PARAPHRASES.length) %
          MASTER_PROMPT_PARAPHRASES.length
        : sampledPromptVariant;
    const budgetCents =
      options.budgetCentsOverride !== undefined ? options.budgetCentsOverride : persona.budget_cents;
    const model = weightedModels[i % weightedModels.length] ?? prng.pick(models);
    const fallbackModels = [...fallbackPool]
      .filter((fb) => fb.id !== model.id)
      .sort((a, b) => (b.rpm_limit ?? 60) - (a.rpm_limit ?? 60))
      .map((fb) => ({
        model: fb.id,
        temperature: fb.temperature,
        reasoning_effort: fb.reasoning_effort,
        max_tokens: fb.max_tokens ?? 2048,
        price_per_1m_in_cents: fb.price_per_1m_in_cents,
        price_per_1m_out_cents: fb.price_per_1m_out_cents,
      }));
    const mission = prng.pick(missions);
    const runSeed = prng.nextInt(0x7fffffff);
    const runId = makeContractId("run", `${prng.nextAlnum(8)}${i + 1}`);
    // Seeded neutral organic search rank between positions 2 and 5 (0-indexed 1..4).
    const spliceRankIndex = 1 + prng.nextInt(4);
    // Light launch stagger across short waves so larger batches do not spike RPM at t=0.
    const startDelayMs =
      options.agentCount > 4 ? Math.min(20_000, Math.floor(i / 6) * 1_200 + prng.nextInt(500)) : 0;

    const extraHeadersByOrigin: Record<string, Record<string, string>> | undefined = normalizedTargetOrigin
      ? {
          [normalizedTargetOrigin]: {
            "X-Pricing-Variant": variant.id,
            "X-Run-Id": runId,
          },
        }
      : undefined;

    const searchSplice = normalizedTargetOrigin
      ? buildLumenFrameSearchSplice(normalizedTargetOrigin, spliceRankIndex)
      : undefined;

    const config: AgentRunConfig = {
      run_id: runId,
      experiment_id: experiment.id,
      variant_id: variant.id,
      seed: runSeed,
      llm: {
        model: model.id,
        base_url: baseUrl,
        temperature: model.temperature,
        reasoning_effort: model.reasoning_effort,
        max_tokens: model.max_tokens ?? 2048,
        price_per_1m_in_cents: model.price_per_1m_in_cents,
        price_per_1m_out_cents: model.price_per_1m_out_cents,
        fallback_models: fallbackModels.length > 0 ? fallbackModels : undefined,
      },
      persona: {
        persona_id: persona.persona_id,
        persona_label: persona.persona_label,
        prompt_variant: promptVariant,
        budget_cents: budgetCents,
        currency: persona.currency,
        system_instructions: buildPersonaSystemInstructions(promptVariant, persona),
        buyer_name: persona.buyer_name,
        buyer_email: makeBuyerEmail(persona, runId),
        corporate_card: createCorporateCard(persona.buyer_name),
      },
      mission,
      browser: {
        headless,
        mode: options.browserMode,
        extra_headers_by_origin: extraHeadersByOrigin,
      },
      max_steps: maxSteps,
      timeout_ms: timeoutMs,
      ...(startDelayMs > 0 ? { start_delay_ms: startDelayMs } : {}),
      sandbox_id: null,
      search_endpoint: options.searchEndpoint,
      search_splice: searchSplice,
      target_matcher: targetMatcher,
    };

    plans.push({ runId, variant, config });
  }

  return plans;
}

function buildErrorRun(
  plan: PlannedAgentRun,
  sandboxId: string | null,
  startedAt: string,
  endedAt: string,
  reason: string,
  traceUrl: string | null,
): { run: AgentRun; trace: AgentTrace } {
  const run = validateAgentRun({
    id: plan.runId,
    experiment_id: plan.config.experiment_id,
    variant_id: plan.config.variant_id,
    agent: {
      persona_id: plan.config.persona.persona_id,
      persona_label: plan.config.persona.persona_label,
      prompt_variant: plan.config.persona.prompt_variant,
      model: plan.config.llm.model,
      budget_cents: plan.config.persona.budget_cents,
    },
    mission: plan.config.mission,
    sandbox_id: sandboxId,
    started_at: startedAt,
    ended_at: endedAt,
    outcome: "error",
    chosen_vendor: null,
    reason,
    vendors_seen: [],
    mentions_test: false,
    tokens_in: 0,
    tokens_out: 0,
    cost_cents: 0,
    trace_url: traceUrl,
  });

  const trace: AgentTrace = {
    run_id: plan.runId,
    experiment_id: plan.config.experiment_id,
    variant_id: plan.config.variant_id,
    model: plan.config.llm.model,
    seed: plan.config.seed,
    started_at: startedAt,
    ended_at: endedAt,
    steps: [
      {
        step: 1,
        timestamp: endedAt,
        kind: "error",
        content: reason,
      },
    ],
  };

  return { run, trace };
}

function makeTraceUrl(traceBaseUrl: string | undefined, experimentId: string, runId: string): string | null {
  if (!traceBaseUrl) return null;
  const trimmed = traceBaseUrl.replace(/\/+$/, "");
  return `${trimmed}/traces/${encodeURIComponent(experimentId)}/${encodeURIComponent(runId)}`;
}

async function deleteSandboxWithRetry(
  boatClient: BoatClient,
  sandboxId: string,
  sleep: (ms: number) => Promise<void>,
): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await boatClient.deleteSandbox(sandboxId);
      return null;
    } catch (err) {
      if (attempt === 0) {
        await sleep(500);
        continue;
      }
      const message = err instanceof Error ? err.message : String(err);
      return `Failed to delete sandbox ${sandboxId}: ${message}`;
    }
  }
  return null;
}

async function executeOneBoatAgent(params: {
  boatClient: BoatClient;
  sandbox: BoatSandbox;
  plan: PlannedAgentRun;
  bundleFiles: Array<{ filename: string; content: string }>;
  verdaApiKey: string;
  traceBaseUrl?: string;
  now: () => Date;
}): Promise<{ run: AgentRun; trace: AgentTrace }> {
  const { boatClient, sandbox, plan, bundleFiles, verdaApiKey, traceBaseUrl, now } = params;
  const startedAt = now().toISOString();
  const traceUrl = makeTraceUrl(traceBaseUrl, plan.config.experiment_id, plan.runId);

  try {
    await boatClient.waitUntilReady(sandbox.id);

    for (const file of bundleFiles) {
      await boatClient.writeFile(sandbox.id, `/home/user/buyer-agent/${file.filename}`, file.content);
    }

    const vmConfig: AgentRunConfig = {
      ...plan.config,
      sandbox_id: sandbox.id,
      browser: {
        ...plan.config.browser,
        mode: "playwright",
        headless: false,
      },
    };

    const timeoutSeconds = Math.min(600, Math.max(30, Math.ceil(plan.config.timeout_ms / 1000) + 30));
    const cmdResult = await boatClient.runCommand(sandbox.id, {
      command: "node /home/user/buyer-agent/runner.ts --stdin",
      cwd: "/home/user/buyer-agent",
      env: {
        VERDA_API_KEY: verdaApiKey,
        DISPLAY: ":0",
      },
      stdin: JSON.stringify(vmConfig),
      timeoutSeconds,
    });

    if (cmdResult.timedOut) {
      return buildErrorRun(
        plan,
        sandbox.id,
        startedAt,
        now().toISOString(),
        `Boat command timed out after ${timeoutSeconds}s.`,
        traceUrl,
      );
    }

    if (!cmdResult.ok) {
      const safeErr = redactSecret(
        cmdResult.stderr.trim() || `Agent exited with code ${String(cmdResult.exitCode)}.`,
        verdaApiKey,
      );
      return buildErrorRun(plan, sandbox.id, startedAt, now().toISOString(), safeErr.slice(0, 500), traceUrl);
    }

    const output: AgentExecutionOutput = extractAgentOutputFromStdout(cmdResult.stdout);
    const validatedRun = validateAgentRun({
      ...output.run,
      sandbox_id: sandbox.id,
      trace_url: traceUrl,
    });
    return { run: validatedRun, trace: output.trace };
  } catch (err) {
    const message = redactSecret(err instanceof Error ? err.message : String(err), verdaApiKey);
    return buildErrorRun(plan, sandbox.id, startedAt, now().toISOString(), message.slice(0, 500), traceUrl);
  }
}

export async function runExperiment(options: RunExperimentOptions): Promise<RunExperimentResult> {
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => new Date());
  let validatedExp = validateExperiment({ ...options.experiment, status: "running" });

  // Register experiment + opaque per-run sessions on mock/ (LumenFrame) so Creem test products
  // exist for every variant and every checkout webhook carries { experiment_id, variant_id, run_id }.
  let normalizedTargetOrigin: string | undefined;
  if (options.targetOrigin) {
    normalizedTargetOrigin = new URL(options.targetOrigin).origin;
    if (!options.skipMockRegistration) {
      const hydrated = await registerMockExperiment(normalizedTargetOrigin, validatedExp, {
        adminKey: options.mockAdminKey,
        fetchImpl: options.mockFetchImpl,
      });
      if (hydrated) {
        try {
          validatedExp = validateExperiment({ ...hydrated, status: "running" });
        } catch {
          // Keep locally validated experiment if mock returns a partial shape.
        }
      }
    }
  }

  const resolvedBrowserMode = options.browserMode ?? (options.mode === "local" ? "http" : "playwright");
  const plans = planAgentAssignments(validatedExp, {
    ...options,
    browserMode: resolvedBrowserMode,
  });

  if (normalizedTargetOrigin && !options.skipMockRegistration) {
    await Promise.all(
      plans.map(async (plan) => {
        const session = await createMockSession(
          normalizedTargetOrigin,
          {
            experiment_id: validatedExp.id,
            variant_id: plan.variant.id,
            run_id: plan.runId,
          },
          {
            adminKey: options.mockAdminKey,
            fetchImpl: options.mockFetchImpl,
          },
        );
        if (session) {
          const existing = plan.config.browser.extra_headers_by_origin?.[normalizedTargetOrigin] ?? {};
          plan.config.browser.extra_headers_by_origin = {
            ...plan.config.browser.extra_headers_by_origin,
            [normalizedTargetOrigin]: {
              ...existing,
              [session.header_name]: session.header_value,
            },
          };
        }
      }),
    );
  }

  const liveSlots =
    options.mode === "local"
      ? Math.min(plans.length, Math.max(1, options.maxConcurrency ?? 12))
      : plans.length;
  await attachLiveReporting(plans, validatedExp, liveSlots, options.live ?? null);

  const runs: AgentRun[] = [];
  const traces: AgentTrace[] = [];
  const cleanupErrors: string[] = [];

  // Serialize onRunComplete writes so concurrent completions stream to disk/UI immediately without racing.
  let persistChain = Promise.resolve();
  const recordCompletion = (run: AgentRun, trace: AgentTrace): Promise<void> => {
    runs.push(run);
    traces.push(trace);
    if (!options.onRunComplete) return Promise.resolve();
    const callback = options.onRunComplete;
    persistChain = persistChain.then(() => Promise.resolve(callback(run, trace)));
    return persistChain;
  };

  if (options.mode === "local") {
    const concurrency = Math.min(plans.length, Math.max(1, options.maxConcurrency ?? 12));
    let nextIndex = 0;

    const worker = async (): Promise<void> => {
      while (true) {
        const idx = nextIndex;
        if (idx >= plans.length) return;
        nextIndex += 1;
        const plan = plans[idx];
        if (!plan) return;

        const traceUrl = makeTraceUrl(options.traceBaseUrl, validatedExp.id, plan.runId);
        const startedAt = now().toISOString();
        let completed: { run: AgentRun; trace: AgentTrace };
        try {
          const output = await runBuyerAgent(plan.config, {
            ...options.localRunnerOptions,
            apiKey: options.verdaApiKey,
            now,
          });
          const validatedRun = validateAgentRun({
            ...output.run,
            sandbox_id: null,
            trace_url: traceUrl,
          });
          completed = { run: validatedRun, trace: output.trace };
        } catch (err) {
          const message = redactSecret(err instanceof Error ? err.message : String(err), options.verdaApiKey);
          completed = buildErrorRun(plan, null, startedAt, now().toISOString(), message, traceUrl);
        }
        await recordCompletion(completed.run, completed.trace);
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    await persistChain;

    const doneExperiment = validateExperiment({ ...validatedExp, status: "done" });
    return { experiment: doneExperiment, runs, traces, cleanupErrors };
  }

  // Boat mode
  if (!options.boatClient) {
    throw new Error("boatClient is required when running an experiment in 'boat' mode.");
  }
  const boatClient = options.boatClient;
  const limits = await boatClient.getLimits();
  if (!limits.canStart) {
    throw new Error(
      "Boat reports canStart=false. Check wallet balance and quotas with `boat limits --all --json`.",
    );
  }
  const availableConcurrent = limits.maxConcurrent - limits.currentSandboxes;
  if (availableConcurrent <= 0) {
    throw new Error(
      `Boat concurrency limit reached (${limits.currentSandboxes}/${limits.maxConcurrent} sandboxes active). Delete leftover sandboxes first.`,
    );
  }
  const maxConcurrent = Math.max(
    1,
    Math.min(availableConcurrent, options.maxConcurrency ?? availableConcurrent),
  );
  const startsPerMinute = Math.max(1, limits.startsPerMinute);
  const bundleFiles = loadAgentBundleSources();
  const vmType: BoatVmType = options.vmType ?? "small";

  let windowStartMs = now().getTime();
  // Honor remaining quota already consumed in the current Boat rolling minute window.
  let startsInWindow = Math.max(0, startsPerMinute - Math.min(startsPerMinute, limits.minuteRemaining));
  let cursor = 0;

  while (cursor < plans.length) {
    const elapsedMs = now().getTime() - windowStartMs;
    if (elapsedMs >= 60_000) {
      windowStartMs = now().getTime();
      startsInWindow = 0;
    }

    const remainingStartsThisMinute = startsPerMinute - startsInWindow;
    if (remainingStartsThisMinute <= 0) {
      const waitMs = Math.max(100, 60_000 - elapsedMs + 250);
      await sleep(waitMs);
      windowStartMs = now().getTime();
      startsInWindow = 0;
      continue;
    }

    const batchSize = Math.min(plans.length - cursor, maxConcurrent, remainingStartsThisMinute);
    const batchPlans = plans.slice(cursor, cursor + batchSize);
    cursor += batchSize;
    startsInWindow += batchSize;

    const sandboxes = await boatClient.createSandboxes({
      from: options.boatSnapshot,
      type: vmType,
      count: batchPlans.length,
      ttlSeconds: 3600,
      noEnv: true,
    });

    const createdIds = sandboxes.map((s) => s.id);
    const deletedIds = new Set<string>();
    const deleteOnce = async (sandboxId: string): Promise<void> => {
      if (deletedIds.has(sandboxId)) return;
      deletedIds.add(sandboxId);
      const errMsg = await deleteSandboxWithRetry(boatClient, sandboxId, sleep);
      if (errMsg) {
        cleanupErrors.push(errMsg);
      }
    };

    try {
      await Promise.all(
        batchPlans.map(async (plan, idx) => {
          const sandbox = sandboxes[idx];
          if (!sandbox) {
            const errItem = buildErrorRun(
              plan,
              null,
              now().toISOString(),
              now().toISOString(),
              "Boat returned fewer sandboxes than requested for this batch.",
              makeTraceUrl(options.traceBaseUrl, validatedExp.id, plan.runId),
            );
            await recordCompletion(errItem.run, errItem.trace);
            return;
          }
          let item: { run: AgentRun; trace: AgentTrace };
          try {
            item = await executeOneBoatAgent({
              boatClient,
              sandbox,
              plan,
              bundleFiles,
              verdaApiKey: options.verdaApiKey,
              traceBaseUrl: options.traceBaseUrl,
              now,
            });
          } finally {
            // Delete each sandbox as soon as its agent completes to stop billing immediately.
            await deleteOnce(sandbox.id);
          }
          await recordCompletion(item.run, item.trace);
        }),
      );
      await persistChain;
    } finally {
      const remainingIds = createdIds.filter((id) => !deletedIds.has(id));
      await Promise.all(remainingIds.map((sandboxId) => deleteOnce(sandboxId)));
    }
  }

  const doneExperiment = validateExperiment({ ...validatedExp, status: "done" });
  return { experiment: doneExperiment, runs, traces, cleanupErrors };
}
