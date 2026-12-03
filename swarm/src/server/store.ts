import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentRun, Experiment } from "@arctic/contracts";
import type { AgentTrace } from "../agent/config.ts";
import { validateAgentRun, validateExperiment } from "../orchestrator/validate.ts";

export type DataSourceKind = "live" | "fixture";

export interface SwarmStoreOptions {
  dataDir?: string;
  fixtureMode?: boolean;
  contractsFixturesDir?: string;
}

const EXP_ID_RE = /^exp_[A-Za-z0-9]+$/;
const RUN_ID_RE = /^run_[A-Za-z0-9]+$/;

const DEFAULT_SWARM_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const DEFAULT_DATA_DIR = join(DEFAULT_SWARM_ROOT, "data");
const DEFAULT_CONTRACTS_FIXTURES_DIR = fileURLToPath(
  new URL("../../../packages/contracts/fixtures", import.meta.url),
);

function atomicWriteJson(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tempPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    renameSync(tempPath, filePath);
  } catch (err) {
    rmSync(tempPath, { force: true });
    throw err;
  }
}

function assertValidExperimentId(experimentId: string): void {
  if (!EXP_ID_RE.test(experimentId)) {
    throw new Error(`Invalid experiment id '${experimentId}'.`);
  }
}

function assertValidRunId(runId: string): void {
  if (!RUN_ID_RE.test(runId)) {
    throw new Error(`Invalid run id '${runId}'.`);
  }
}

export class SwarmStore {
  readonly dataDir: string;
  readonly fixtureMode: boolean;
  private readonly contractsFixturesDir: string;

  constructor(options: SwarmStoreOptions = {}) {
    this.dataDir = options.dataDir ?? process.env.SWARM_DATA_DIR ?? DEFAULT_DATA_DIR;
    this.fixtureMode = options.fixtureMode ?? process.env.SWARM_FIXTURE_MODE === "1";
    this.contractsFixturesDir = options.contractsFixturesDir ?? DEFAULT_CONTRACTS_FIXTURES_DIR;
  }

  private experimentsRoot(): string {
    return join(this.dataDir, "experiments");
  }

  private experimentDir(experimentId: string): string {
    assertValidExperimentId(experimentId);
    return join(this.experimentsRoot(), experimentId);
  }

  private experimentPath(experimentId: string): string {
    return join(this.experimentDir(experimentId), "experiment.json");
  }

  private runsPath(experimentId: string): string {
    return join(this.experimentDir(experimentId), "runs.json");
  }

  private tracePath(experimentId: string, runId: string): string {
    assertValidExperimentId(experimentId);
    assertValidRunId(runId);
    return join(this.experimentDir(experimentId), "traces", `${runId}.json`);
  }

  saveExperiment(raw: Experiment): Experiment {
    const validated = validateExperiment(raw);
    atomicWriteJson(this.experimentPath(validated.id), validated);
    return validated;
  }

  saveRuns(experimentId: string, rawRuns: readonly AgentRun[]): AgentRun[] {
    assertValidExperimentId(experimentId);
    const validated = rawRuns.map((run) => {
      const parsed = validateAgentRun(run);
      if (parsed.experiment_id !== experimentId) {
        throw new Error(`Run ${parsed.id} belongs to ${parsed.experiment_id}, not ${experimentId}.`);
      }
      return parsed;
    });
    atomicWriteJson(this.runsPath(experimentId), validated);
    return validated;
  }

  appendRun(experimentId: string, rawRun: AgentRun): AgentRun[] {
    assertValidExperimentId(experimentId);
    const validated = validateAgentRun(rawRun);
    if (validated.experiment_id !== experimentId) {
      throw new Error(`Run ${validated.id} belongs to ${validated.experiment_id}, not ${experimentId}.`);
    }
    const existing = this.readLiveRunsForExperiment(experimentId);
    const filtered = existing.filter((item) => item.id !== validated.id);
    const updated = [...filtered, validated];
    atomicWriteJson(this.runsPath(experimentId), updated);
    return updated;
  }

  saveTrace(experimentId: string, runId: string, trace: AgentTrace): void {
    atomicWriteJson(this.tracePath(experimentId, runId), trace);
  }

  readTrace(experimentId: string, runId: string): AgentTrace | null {
    const filePath = this.tracePath(experimentId, runId);
    if (!existsSync(filePath)) return null;
    return JSON.parse(readFileSync(filePath, "utf8")) as AgentTrace;
  }

  private readLiveExperiments(): Experiment[] {
    const root = this.experimentsRoot();
    if (!existsSync(root)) return [];
    const entries = readdirSync(root, { withFileTypes: true });
    const experiments: Experiment[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !EXP_ID_RE.test(entry.name)) continue;
      const filePath = join(root, entry.name, "experiment.json");
      if (!existsSync(filePath)) continue;
      const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
      experiments.push(validateExperiment(parsed));
    }
    experiments.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return experiments;
  }

  private readLiveRunsForExperiment(experimentId: string): AgentRun[] {
    const filePath = this.runsPath(experimentId);
    if (!existsSync(filePath)) return [];
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => validateAgentRun(item));
  }

  private readFixtureExperiments(): Experiment[] {
    const filePath = join(this.contractsFixturesDir, "experiments.json");
    if (!existsSync(filePath)) return [];
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => validateExperiment(item));
  }

  private readFixtureRuns(): AgentRun[] {
    const filePath = join(this.contractsFixturesDir, "agent-runs.json");
    if (!existsSync(filePath)) return [];
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => validateAgentRun(item));
  }

  listExperiments(): { experiments: Experiment[]; source: DataSourceKind } {
    if (!this.fixtureMode) {
      const live = this.readLiveExperiments();
      if (live.length > 0) {
        return { experiments: live, source: "live" };
      }
    }
    return { experiments: this.readFixtureExperiments(), source: "fixture" };
  }

  getExperiment(experimentId: string): { experiment: Experiment; source: DataSourceKind } | null {
    assertValidExperimentId(experimentId);
    if (!this.fixtureMode) {
      const livePath = this.experimentPath(experimentId);
      if (existsSync(livePath)) {
        const parsed: unknown = JSON.parse(readFileSync(livePath, "utf8"));
        return { experiment: validateExperiment(parsed), source: "live" };
      }
    }
    const fixture = this.readFixtureExperiments().find((item) => item.id === experimentId);
    if (fixture) {
      return { experiment: fixture, source: "fixture" };
    }
    return null;
  }

  listRunsForExperiment(experimentId: string): { runs: AgentRun[]; source: DataSourceKind } | null {
    const found = this.getExperiment(experimentId);
    if (!found) return null;
    if (found.source === "live") {
      return { runs: this.readLiveRunsForExperiment(experimentId), source: "live" };
    }
    const fixtureRuns = this.readFixtureRuns().filter((run) => run.experiment_id === experimentId);
    return { runs: fixtureRuns, source: "fixture" };
  }

  listAllRuns(): { runs: AgentRun[]; source: DataSourceKind } {
    const { experiments, source } = this.listExperiments();
    if (source === "fixture") {
      return { runs: this.readFixtureRuns(), source: "fixture" };
    }
    const allRuns: AgentRun[] = [];
    for (const exp of experiments) {
      allRuns.push(...this.readLiveRunsForExperiment(exp.id));
    }
    return { runs: allRuns, source: "live" };
  }
}
