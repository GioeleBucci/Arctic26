import { AgentRun, Experiment } from "@arctic/contracts";
import rawFixtureRuns from "@arctic/contracts/fixtures/agent-runs";
import rawFixtureExperiments from "@arctic/contracts/fixtures/experiments";
import type { AgentTrace } from "../src/agent/config.ts";
import type { BuildSnapshotResult } from "../src/boat/snapshot.ts";

export type DataSourceKind = "live" | "fixture";

export interface SnapshotJobState {
  status: "idle" | "running" | "done" | "error";
  logs: string[];
  result: BuildSnapshotResult | null;
  error: string | null;
}

const SNAPSHOT_JOB_ROW_ID = "latest";

function parseFixtureExperiments(): Experiment[] {
  return Array.isArray(rawFixtureExperiments)
    ? rawFixtureExperiments.map((item) => Experiment.parse(item))
    : [];
}

function parseFixtureRuns(): AgentRun[] {
  return Array.isArray(rawFixtureRuns) ? rawFixtureRuns.map((item) => AgentRun.parse(item)) : [];
}

export class SwarmD1Repository {
  private readonly db: D1Database;

  constructor(db: D1Database) {
    this.db = db;
  }

  async ping(): Promise<boolean> {
    try {
      await this.db.prepare("SELECT 1 AS ok").first();
      return true;
    } catch {
      return false;
    }
  }

  async saveExperiment(raw: Experiment, expectedRuns?: number): Promise<Experiment> {
    const validated = Experiment.parse(raw);
    const json = JSON.stringify(validated);
    if (expectedRuns !== undefined) {
      await this.db
        .prepare(
          `INSERT INTO swarm_experiments (id, status, created_at, expected_runs, payload_json)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             status = excluded.status,
             expected_runs = excluded.expected_runs,
             payload_json = excluded.payload_json`,
        )
        .bind(validated.id, validated.status, validated.created_at, expectedRuns, json)
        .run();
    } else {
      await this.db
        .prepare(
          `INSERT INTO swarm_experiments (id, status, created_at, expected_runs, payload_json)
           VALUES (?, ?, ?, 0, ?)
           ON CONFLICT(id) DO UPDATE SET
             status = excluded.status,
             payload_json = excluded.payload_json`,
        )
        .bind(validated.id, validated.status, validated.created_at, json)
        .run();
    }
    return validated;
  }

  async listExperiments(): Promise<{
    experiments: Experiment[];
    source: DataSourceKind;
    fixture_mode: boolean;
  }> {
    try {
      const result = await this.db
        .prepare("SELECT payload_json FROM swarm_experiments ORDER BY created_at DESC LIMIT 100")
        .all<{ payload_json: string }>();
      const rows = result.results ?? [];
      if (rows.length > 0) {
        const experiments = rows.map((row) => Experiment.parse(JSON.parse(row.payload_json)));
        return { experiments, source: "live", fixture_mode: false };
      }
    } catch {
      // Fall back to fixtures if migration has not run yet.
    }
    return { experiments: parseFixtureExperiments(), source: "fixture", fixture_mode: true };
  }

  async getExperiment(
    experimentId: string,
  ): Promise<{ experiment: Experiment; source: DataSourceKind; expectedRuns: number } | null> {
    try {
      const row = await this.db
        .prepare("SELECT payload_json, expected_runs FROM swarm_experiments WHERE id = ?")
        .bind(experimentId)
        .first<{ payload_json: string; expected_runs: number }>();
      if (row) {
        return {
          experiment: Experiment.parse(JSON.parse(row.payload_json)),
          source: "live",
          expectedRuns: Number(row.expected_runs ?? 0),
        };
      }
    } catch {
      // Fall through to fixture lookup.
    }
    const fixture = parseFixtureExperiments().find((item) => item.id === experimentId);
    if (fixture) {
      return { experiment: fixture, source: "fixture", expectedRuns: 0 };
    }
    return null;
  }

  async saveRunAndCheckCompletion(rawRun: AgentRun, trace: AgentTrace): Promise<AgentRun> {
    const validated = AgentRun.parse(rawRun);
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO swarm_runs (id, experiment_id, variant_id, outcome, started_at, payload_json)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             outcome = excluded.outcome,
             payload_json = excluded.payload_json`,
        )
        .bind(
          validated.id,
          validated.experiment_id,
          validated.variant_id,
          validated.outcome,
          validated.started_at,
          JSON.stringify(validated),
        ),
      this.db
        .prepare(
          `INSERT INTO swarm_traces (run_id, experiment_id, payload_json)
           VALUES (?, ?, ?)
           ON CONFLICT(run_id) DO UPDATE SET payload_json = excluded.payload_json`,
        )
        .bind(validated.id, validated.experiment_id, JSON.stringify(trace)),
    ]);

    const expInfo = await this.getExperiment(validated.experiment_id);
    if (expInfo && expInfo.source === "live" && expInfo.experiment.status === "running") {
      const countRow = await this.db
        .prepare("SELECT COUNT(*) AS cnt FROM swarm_runs WHERE experiment_id = ?")
        .bind(validated.experiment_id)
        .first<{ cnt: number }>();
      const completed = Number(countRow?.cnt ?? 0);
      if (expInfo.expectedRuns > 0 && completed >= expInfo.expectedRuns) {
        await this.saveExperiment({ ...expInfo.experiment, status: "done" }, expInfo.expectedRuns);
      }
    }

    return validated;
  }

  async listRunsForExperiment(
    experimentId: string,
  ): Promise<{ runs: AgentRun[]; source: DataSourceKind; fixture_mode: boolean } | null> {
    const found = await this.getExperiment(experimentId);
    if (!found) return null;
    if (found.source === "fixture") {
      const fixtureRuns = parseFixtureRuns().filter((run) => run.experiment_id === experimentId);
      return { runs: fixtureRuns, source: "fixture", fixture_mode: true };
    }
    const result = await this.db
      .prepare("SELECT payload_json FROM swarm_runs WHERE experiment_id = ? ORDER BY started_at ASC")
      .bind(experimentId)
      .all<{ payload_json: string }>();
    const runs = (result.results ?? []).map((row) => AgentRun.parse(JSON.parse(row.payload_json)));
    return { runs, source: "live", fixture_mode: false };
  }

  async listAllRuns(): Promise<{ runs: AgentRun[]; source: DataSourceKind; fixture_mode: boolean }> {
    const { source } = await this.listExperiments();
    if (source === "fixture") {
      return { runs: parseFixtureRuns(), source: "fixture", fixture_mode: true };
    }
    const result = await this.db
      .prepare("SELECT payload_json FROM swarm_runs ORDER BY started_at DESC LIMIT 500")
      .all<{ payload_json: string }>();
    const runs = (result.results ?? []).map((row) => AgentRun.parse(JSON.parse(row.payload_json)));
    return { runs, source: "live", fixture_mode: false };
  }

  async readTrace(experimentId: string, runId: string): Promise<AgentTrace | null> {
    try {
      const row = await this.db
        .prepare("SELECT payload_json FROM swarm_traces WHERE experiment_id = ? AND run_id = ?")
        .bind(experimentId, runId)
        .first<{ payload_json: string }>();
      if (!row) return null;
      return JSON.parse(row.payload_json) as AgentTrace;
    } catch {
      return null;
    }
  }

  async getSnapshotJob(): Promise<SnapshotJobState> {
    try {
      const row = await this.db
        .prepare("SELECT status, logs_json, result_json, error FROM swarm_snapshot_jobs WHERE id = ?")
        .bind(SNAPSHOT_JOB_ROW_ID)
        .first<{
          status: SnapshotJobState["status"];
          logs_json: string;
          result_json: string | null;
          error: string | null;
        }>();
      if (row) {
        return {
          status: row.status,
          logs: JSON.parse(row.logs_json) as string[],
          result: row.result_json ? (JSON.parse(row.result_json) as BuildSnapshotResult) : null,
          error: row.error,
        };
      }
    } catch {
      // Ignore if table does not exist yet.
    }
    return { status: "idle", logs: [], result: null, error: null };
  }

  async saveSnapshotJob(state: SnapshotJobState): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO swarm_snapshot_jobs (id, status, logs_json, result_json, error, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           logs_json = excluded.logs_json,
           result_json = excluded.result_json,
           error = excluded.error,
           updated_at = excluded.updated_at`,
      )
      .bind(
        SNAPSHOT_JOB_ROW_ID,
        state.status,
        JSON.stringify(state.logs),
        state.result ? JSON.stringify(state.result) : null,
        state.error,
        new Date().toISOString(),
      )
      .run();
  }
}
