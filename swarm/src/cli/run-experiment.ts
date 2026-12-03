import { pathToFileURL } from "node:url";
import { BoatClient, type BoatVmType } from "../boat/client.ts";
import { DEFAULT_TARGET_ORIGIN } from "../orchestrator/mock-client.ts";
import { DEFAULT_VERDA_MODELS, type VerdaModelSpec } from "../orchestrator/prompts.ts";
import { createExperiment, runExperiment } from "../orchestrator/scheduler.ts";
import { SwarmStore } from "../server/store.ts";

function getFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

function parseIntFlag(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined) return fallback;
  if (!/^-?\d+$/.test(raw.trim())) {
    throw new Error(`Invalid integer for ${name}: '${raw}'.`);
  }
  return Number.parseInt(raw.trim(), 10);
}

function parseModelsFlag(raw: string | undefined): readonly VerdaModelSpec[] | undefined {
  if (!raw) return undefined;
  const ids = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (ids.length === 0) return undefined;
  return ids.map((id) => {
    const preset = DEFAULT_VERDA_MODELS.find((m) => m.id === id);
    return (
      preset ?? {
        id,
        label: id,
        temperature: 0.4,
        price_per_1m_in_cents: 50,
        price_per_1m_out_cents: 150,
      }
    );
  });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const modeArg = getFlag(args, "--mode") ?? (args.includes("--boat") ? "boat" : "local");
  if (modeArg !== "boat" && modeArg !== "local") {
    console.error(`Invalid --mode '${modeArg}'. Expected boat or local.`);
    process.exitCode = 1;
    return;
  }
  const mode = modeArg;
  const agentCount = parseIntFlag(getFlag(args, "--agents"), 3, "--agents");
  const seed = parseIntFlag(getFlag(args, "--seed"), 42, "--seed");
  const name = getFlag(args, "--name") ?? `Swarm pricing run (${mode})`;
  const vmTypeArg = getFlag(args, "--vm-type") ?? "small";
  if (vmTypeArg !== "small" && vmTypeArg !== "default" && vmTypeArg !== "large" && vmTypeArg !== "xlarge") {
    console.error(`Invalid --vm-type '${vmTypeArg}'. Expected small, default, large, or xlarge.`);
    process.exitCode = 1;
    return;
  }
  const vmType: BoatVmType = vmTypeArg;
  const maxConcurrencyArg = getFlag(args, "--max-concurrency");
  const maxConcurrency =
    maxConcurrencyArg !== undefined ? parseIntFlag(maxConcurrencyArg, 1, "--max-concurrency") : undefined;
  const noTarget = args.includes("--no-target");
  const targetOriginRaw = noTarget
    ? undefined
    : (getFlag(args, "--target-origin") ?? (process.env.MOCK_API_URL?.trim() || DEFAULT_TARGET_ORIGIN));
  const targetOrigin = targetOriginRaw ? new URL(targetOriginRaw).origin : undefined;
  const models = parseModelsFlag(getFlag(args, "--models"));
  const boatSnapshot = getFlag(args, "--snapshot") ?? (process.env.BOAT_SNAPSHOT?.trim() || undefined);
  const allowBaseImage = args.includes("--allow-base-image");

  const verdaApiKey = process.env.VERDA_API_KEY;
  if (!verdaApiKey) {
    console.error("Missing VERDA_API_KEY in environment. Add VERDA_API_KEY to .env.");
    process.exitCode = 1;
    return;
  }

  let boatClient: BoatClient | undefined;
  if (mode === "boat") {
    const boatApiKey = process.env.BOAT_API_KEY;
    if (!boatApiKey) {
      console.error("Missing BOAT_API_KEY in environment. Pass --mode local or set BOAT_API_KEY in .env.");
      process.exitCode = 1;
      return;
    }
    if (!boatSnapshot && !allowBaseImage) {
      console.error(
        "Missing BOAT_SNAPSHOT. Build one with `pnpm --filter @arctic/swarm snapshot:build` or pass --snapshot <name> (or --allow-base-image).",
      );
      process.exitCode = 1;
      return;
    }
    boatClient = new BoatClient({ apiKey: boatApiKey });
  }

  const store = new SwarmStore();
  const experiment = createExperiment({ name, seed });
  store.saveExperiment({ ...experiment, status: "running" });

  console.log(
    `Starting ${experiment.id} (${agentCount} agents, mode=${mode}, seed=${seed}, variants=${experiment.variants.length})...`,
  );

  let result: Awaited<ReturnType<typeof runExperiment>>;
  try {
    result = await runExperiment({
      experiment,
      mode,
      agentCount,
      models,
      boatClient,
      boatSnapshot,
      vmType,
      verdaApiKey,
      maxConcurrency,
      targetOrigin,
      headless: mode === "local",
      traceBaseUrl: `http://127.0.0.1:${process.env.SWARM_PORT ?? "4002"}`,
      onRunComplete: (run, trace) => {
        store.saveTrace(experiment.id, run.id, trace);
        store.appendRun(experiment.id, run);
        console.log(
          `[${run.id}] variant=${run.variant_id} model=${run.agent.model} outcome=${String(run.outcome)} vendor=${String(run.chosen_vendor)} cost=${run.cost_cents}c`,
        );
      },
    });
  } catch (err) {
    store.saveExperiment({
      ...experiment,
      status: "done",
      notes: `${experiment.notes} (stopped with error)`,
    });
    throw err;
  }

  store.saveExperiment(result.experiment);
  store.saveRuns(result.experiment.id, result.runs);

  if (result.cleanupErrors.length > 0) {
    console.error("Sandbox cleanup warnings:", result.cleanupErrors);
  }
  console.log(
    `Experiment ${result.experiment.id} complete. Saved ${result.runs.length} runs to ${store.dataDir}.`,
  );
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  await main();
}
