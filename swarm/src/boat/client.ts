/**
 * Thin native-fetch REST client for Boat (https://boat.dev/api/v1).
 * Secrets are never baked into sandboxes (noEnv defaults to true) and never logged.
 */

export type BoatVmType = "small" | "default" | "large" | "xlarge";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface BoatClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

export interface BoatLimits {
  canStart: boolean;
  maxConcurrent: number;
  currentSandboxes: number;
  startsPerMinute: number;
  minuteRemaining: number;
  hourLimit: number | null;
  dayLimit: number | null;
  walletBalanceDollars: number | null;
  raw: Record<string, unknown>;
}

export interface BoatSandbox {
  id: string;
  state: string;
  type: string;
  noEnv: boolean;
  createdAt: string | null;
}

export interface BoatNetworkPolicy {
  mode?: "allow" | "deny";
  allow?: string[];
  inbound?: "open" | "boat-only";
}

export interface CreateSandboxesInput {
  from?: string;
  type?: BoatVmType;
  count?: number;
  ttlSeconds?: number;
  noEnv?: boolean;
  /** Omit for default open outbound internet. */
  network?: BoatNetworkPolicy;
}

export interface RunCommandInput {
  command: string;
  env?: Record<string, string>;
  stdin?: string;
  timeoutSeconds?: number;
  cwd?: string;
  detached?: boolean;
}

export interface DetachedCommandResult {
  processId: number;
  pid: number;
  commandId: string | null;
}

export interface CommandResult {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  oomKilled: boolean;
  signal: string | null;
  commandId: string | null;
}

export interface SavedSnapshotResult {
  name: string;
  sandboxId: string;
  status: string;
  error: string | null;
  raw: Record<string, unknown>;
}

export interface SavedSnapshotInfo {
  name: string;
  status: string;
  error: string | null;
  sourceSandboxId: string | null;
}

export interface DesktopStreamResult {
  /** Ephemeral URL with #token=... valid for 10 minutes. Never log or persist to disk. */
  url: string;
  expiresInSeconds: number;
}

export interface WaitUntilReadyOptions {
  timeoutMs?: number;
  pollIntervalMs?: number;
}

const DEFAULT_BASE_URL = "https://boat.dev/api/v1";
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_COMMAND_TIMEOUT_SECONDS = 600;
const READY_STATES = new Set(["running", "ready", "idle"]);
const TERMINAL_FAILURE_STATES = new Set(["failed", "error", "deleted", "terminated"]);

export class BoatApiError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;
  readonly responseBody: string;

  constructor(
    message: string,
    status: number,
    responseBody: string,
    retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "BoatApiError";
    this.status = status;
    this.responseBody = responseBody;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function parseRetryAfter(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const parsed = Number(headerValue);
  if (Number.isFinite(parsed) && parsed >= 0) {
    return parsed;
  }
  const timestamp = Date.parse(headerValue);
  if (Number.isFinite(timestamp)) {
    const deltaSeconds = Math.ceil((timestamp - Date.now()) / 1000);
    return Math.max(0, deltaSeconds);
  }
  return null;
}

function parseSandbox(raw: unknown): BoatSandbox {
  if (!isRecord(raw)) {
    throw new Error("Boat API returned a non-object sandbox record.");
  }
  const id = readString(raw.id);
  if (!id) {
    throw new Error("Boat API sandbox record is missing an id.");
  }
  return {
    id,
    state: readString(raw.state) ?? "unknown",
    type: readString(raw.type) ?? "small",
    noEnv: typeof raw.noEnv === "boolean" ? raw.noEnv : true,
    createdAt: readString(raw.createdAt),
  };
}

function validateFilePath(filePath: string): void {
  if (!filePath || filePath.includes("\0")) {
    throw new Error("Boat file path must be a non-empty string.");
  }
  const segments = filePath.split("/");
  if (segments.includes("..")) {
    throw new Error(`Boat file path must not contain '..': ${filePath}`);
  }
  if (filePath.startsWith("/")) {
    const allowed = filePath.startsWith("/home/user/") || filePath.startsWith("/tmp/");
    if (!allowed) {
      throw new Error(`Boat only permits absolute file writes under /home/user/ or /tmp/: ${filePath}`);
    }
  }
}

export class BoatClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;

  constructor(options: BoatClientOptions) {
    if (!options.apiKey.trim()) {
      throw new Error("BOAT_API_KEY is required to initialize BoatClient.");
    }
    this.apiKey = options.apiKey.trim();
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.sleep = options.sleep ?? defaultSleep;
    this.maxRetries = options.maxRetries ?? 6;
  }

  private async requestJson(
    method: string,
    path: string,
    options?: {
      body?: unknown;
      extraHeaders?: Record<string, string>;
      allowNotFound?: boolean;
    },
  ): Promise<{ status: number; data: Record<string, unknown> }> {
    const url = `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: "application/json",
      ...options?.extraHeaders,
    };
    let serializedBody: string | undefined;
    if (options?.body !== undefined) {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(options.body);
    }

    let attempt = 0;
    while (true) {
      const response = await this.fetchImpl(url, {
        method,
        headers,
        body: serializedBody,
      });

      if (response.status === 404 && options?.allowNotFound) {
        return { status: 404, data: {} };
      }

      if (
        (response.status === 429 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504) &&
        attempt < this.maxRetries
      ) {
        let retryAfterSeconds = parseRetryAfter(response.headers.get("retry-after"));
        if (retryAfterSeconds === null) {
          try {
            const errText = await response.text();
            const parsedErr: unknown = JSON.parse(errText);
            if (isRecord(parsedErr)) {
              const rawSec =
                readNumber(parsedErr.retryAfterSeconds) ??
                readNumber(parsedErr.retry_after_s) ??
                (isRecord(parsedErr.error) ? readNumber(parsedErr.error.retry_after_s) : null);
              if (rawSec !== null && rawSec >= 0) retryAfterSeconds = rawSec;
            }
          } catch {
            // Ignore non-JSON error bodies.
          }
        }
        const jitterMs = Math.round(Math.random() * 900);
        const delayMs =
          retryAfterSeconds !== null
            ? Math.max(250, Math.min(65_000, retryAfterSeconds * 1000))
            : Math.min(16_000, 600 * 2 ** attempt) + jitterMs;
        attempt += 1;
        await this.sleep(delayMs);
        continue;
      }

      const rawText = await response.text();
      if (!response.ok) {
        const retryAfterSeconds = parseRetryAfter(response.headers.get("retry-after"));
        const safeSnippet = rawText.slice(0, 400);
        throw new BoatApiError(
          `Boat ${method} ${path} failed with HTTP ${response.status}: ${safeSnippet}`,
          response.status,
          safeSnippet,
          retryAfterSeconds,
        );
      }

      if (!rawText.trim()) {
        return { status: response.status, data: {} };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new BoatApiError(
          `Boat ${method} ${path} returned non-JSON body.`,
          response.status,
          rawText.slice(0, 400),
        );
      }
      return {
        status: response.status,
        data: isRecord(parsed) ? parsed : { value: parsed },
      };
    }
  }

  async getLimits(): Promise<BoatLimits> {
    const { data } = await this.requestJson("GET", "/limits");
    const concurrency = isRecord(data.concurrency) ? data.concurrency : {};
    const currentLimits = isRecord(data.currentLimits) ? data.currentLimits : {};
    const starts = isRecord(data.starts) ? data.starts : {};
    const startLimits = isRecord(data.startLimits) ? data.startLimits : {};
    const minute = isRecord(starts.minute) ? starts.minute : {};
    const hour = isRecord(starts.hour) ? starts.hour : {};
    const day = isRecord(starts.day) ? starts.day : {};
    const wallet = isRecord(data.wallet) ? data.wallet : {};

    const maxConcurrent =
      readNumber(data.maxActiveSandboxes) ??
      readNumber(currentLimits.activeSandboxes) ??
      readNumber(concurrency.maxSandboxes) ??
      readNumber(concurrency.limit) ??
      readNumber(data.maxConcurrent) ??
      2;
    const currentSandboxes =
      readNumber(data.activeSandboxes) ??
      readNumber(concurrency.currentSandboxes) ??
      readNumber(concurrency.current) ??
      0;
    const startsPerMinute =
      readNumber(minute.limit) ??
      readNumber(minute.perMinute) ??
      readNumber(data.maxCreationRequestsPerMinute) ??
      readNumber(startLimits.perMinute) ??
      readNumber(starts.perMinute) ??
      5;
    const minuteRemaining = readNumber(minute.remaining) ?? startsPerMinute;

    return {
      canStart: typeof data.canStart === "boolean" ? data.canStart : true,
      maxConcurrent: Math.max(1, Math.floor(maxConcurrent)),
      currentSandboxes: Math.max(0, Math.floor(currentSandboxes)),
      startsPerMinute: Math.max(1, Math.floor(startsPerMinute)),
      minuteRemaining: Math.max(0, Math.floor(minuteRemaining)),
      hourLimit: readNumber(hour.limit),
      dayLimit: readNumber(day.limit),
      walletBalanceDollars: readNumber(wallet.balanceDollars),
      raw: data,
    };
  }

  async createSandboxes(input: CreateSandboxesInput = {}): Promise<BoatSandbox[]> {
    const count = input.count ?? 1;
    if (!Number.isInteger(count) || count < 1) {
      throw new Error(`Sandbox count must be a positive integer; received ${String(count)}.`);
    }
    const payload: Record<string, unknown> = {
      type: input.type ?? "small",
      count,
      noEnv: input.noEnv ?? true,
      ttlSeconds: input.ttlSeconds ?? 3600,
    };
    if (input.from) {
      payload.from = input.from;
    }
    if (input.network) {
      payload.network = input.network;
    }

    const { data } = await this.requestJson("POST", "/sandboxes", { body: payload });
    if (Array.isArray(data.sandboxes)) {
      return data.sandboxes.map(parseSandbox);
    }
    if (isRecord(data.sandbox)) {
      return [parseSandbox(data.sandbox)];
    }
    if (readString(data.id)) {
      return [parseSandbox(data)];
    }
    throw new Error("Boat POST /sandboxes response did not include sandbox records.");
  }

  async getSandbox(sandboxId: string): Promise<BoatSandbox> {
    const { data } = await this.requestJson("GET", `/sandboxes/${encodeURIComponent(sandboxId)}`);
    if (isRecord(data.sandbox)) {
      return parseSandbox(data.sandbox);
    }
    return parseSandbox(data);
  }

  async waitUntilReady(sandboxId: string, options: WaitUntilReadyOptions = {}): Promise<BoatSandbox> {
    const timeoutMs = options.timeoutMs ?? 120_000;
    const pollIntervalMs = options.pollIntervalMs ?? 1500;
    const deadline = Date.now() + timeoutMs;

    while (true) {
      const sandbox = await this.getSandbox(sandboxId);
      if (READY_STATES.has(sandbox.state)) {
        return sandbox;
      }
      if (TERMINAL_FAILURE_STATES.has(sandbox.state)) {
        throw new Error(`Boat sandbox ${sandboxId} entered terminal state '${sandbox.state}'.`);
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out waiting ${timeoutMs} ms for Boat sandbox ${sandboxId} (last state: '${sandbox.state}').`,
        );
      }
      await this.sleep(pollIntervalMs);
    }
  }

  async writeFile(
    sandboxId: string,
    filePath: string,
    content: string,
    encoding: "utf8" | "base64" = "utf8",
  ): Promise<void> {
    validateFilePath(filePath);
    const byteLength = Buffer.byteLength(content, encoding);
    if (byteLength > MAX_FILE_BYTES) {
      throw new Error(`Boat file write exceeds 5 MiB limit (${byteLength} bytes) for ${filePath}.`);
    }
    await this.requestJson("PUT", `/sandboxes/${encodeURIComponent(sandboxId)}/files`, {
      body: {
        path: filePath,
        content,
        encoding,
      },
    });
  }

  async runCommand(sandboxId: string, input: RunCommandInput): Promise<CommandResult> {
    if (!input.command.trim()) {
      throw new Error("Boat command must be a non-empty string.");
    }
    const rawTimeout = input.timeoutSeconds ?? 300;
    const safeTimeout = Number.isFinite(rawTimeout) ? Math.round(rawTimeout) : 300;
    const timeoutSeconds = Math.min(MAX_COMMAND_TIMEOUT_SECONDS, Math.max(1, safeTimeout));
    const payload: Record<string, unknown> = {
      command: input.command,
      timeoutSeconds,
    };
    if (input.env && Object.keys(input.env).length > 0) {
      payload.env = input.env;
    }
    if (input.stdin !== undefined) {
      payload.stdin = input.stdin;
    }
    if (input.cwd) {
      payload.cwd = input.cwd;
    }

    const { data } = await this.requestJson("POST", `/sandboxes/${encodeURIComponent(sandboxId)}/commands`, {
      body: payload,
    });

    const rawExit = data.exitCode ?? data.exit_code;
    const exitCode = typeof rawExit === "number" && Number.isFinite(rawExit) ? rawExit : null;
    const timedOut = Boolean(data.timedOut ?? data.timed_out ?? false);
    const oomKilled = Boolean(data.oomKilled ?? data.oom_killed ?? false);
    const signal = readString(data.signal);
    const stdout = readString(data.stdout) ?? "";
    const stderr = readString(data.stderr) ?? "";
    // Boat's envelope `success: true` means the RPC completed, even when exitCode !== 0 or timedOut is true.
    const ok = !timedOut && !oomKilled && signal === null && exitCode === 0;

    return {
      ok,
      exitCode,
      stdout,
      stderr,
      timedOut,
      oomKilled,
      signal,
      commandId: readString(data.commandId) ?? readString(data.command_id),
    };
  }

  /**
   * Starts a command asynchronously using Boat's native `detached: true` API.
   * Returns immediately with processId/pid without holding an HTTP connection open.
   */
  async startDetachedCommand(sandboxId: string, input: RunCommandInput): Promise<DetachedCommandResult> {
    if (!input.command.trim()) {
      throw new Error("Boat command must be a non-empty string.");
    }
    const payload: Record<string, unknown> = {
      command: input.command,
      detached: true,
    };
    if (input.env && Object.keys(input.env).length > 0) {
      payload.env = input.env;
    }
    if (input.cwd) {
      payload.cwd = input.cwd;
    }

    const { data } = await this.requestJson("POST", `/sandboxes/${encodeURIComponent(sandboxId)}/commands`, {
      body: payload,
    });
    const processId = readNumber(data.processId) ?? readNumber(data.pid);
    const pid = readNumber(data.pid) ?? processId;
    if (processId === null || pid === null) {
      throw new Error("Boat detached command response did not include processId/pid.");
    }
    return {
      processId,
      pid,
      commandId: readString(data.commandId) ?? readString(data.command_id),
    };
  }

  async createSavedSnapshot(sandboxId: string, name: string): Promise<SavedSnapshotResult> {
    const trimmed = name.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(trimmed)) {
      throw new Error(`Snapshot name must match /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/; received '${name}'.`);
    }
    const { data } = await this.requestJson("POST", "/saved-snapshots", {
      body: {
        sandboxId,
        name: trimmed,
      },
    });
    const snapObj = isRecord(data.snapshot) ? data.snapshot : data;
    return {
      name: readString(snapObj.name) ?? trimmed,
      sandboxId,
      status: readString(snapObj.status) ?? "saving",
      error: readString(snapObj.error),
      raw: data,
    };
  }

  async listSavedSnapshots(): Promise<SavedSnapshotInfo[]> {
    const { data } = await this.requestJson("GET", "/saved-snapshots");
    const rawList = Array.isArray(data.snapshots) ? data.snapshots : [];
    const results: SavedSnapshotInfo[] = [];
    for (const item of rawList) {
      if (!isRecord(item)) continue;
      const name = readString(item.name);
      if (!name) continue;
      results.push({
        name,
        status: readString(item.status) ?? "unknown",
        error: readString(item.error),
        sourceSandboxId: readString(item.sourceSandboxId),
      });
    }
    return results;
  }

  async waitForSavedSnapshot(name: string, options: WaitUntilReadyOptions = {}): Promise<SavedSnapshotInfo> {
    const timeoutMs = options.timeoutMs ?? 240_000;
    const pollIntervalMs = options.pollIntervalMs ?? 2000;
    const deadline = Date.now() + timeoutMs;

    while (true) {
      const snapshots = await this.listSavedSnapshots();
      const found = snapshots.find((s) => s.name === name);
      if (found) {
        if (found.status === "ready") {
          return found;
        }
        if (found.status === "failed" || found.status === "error") {
          throw new Error(`Boat saved snapshot '${name}' failed: ${found.error ?? "unknown snapshot error"}`);
        }
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out waiting ${timeoutMs} ms for Boat saved snapshot '${name}' (last status: '${found?.status ?? "missing"}').`,
        );
      }
      await this.sleep(pollIntervalMs);
    }
  }

  async deleteSandbox(sandboxId: string): Promise<void> {
    if (!sandboxId.trim()) {
      throw new Error("sandboxId is required for deleteSandbox.");
    }
    await this.requestJson("DELETE", `/sandboxes/${encodeURIComponent(sandboxId)}`, {
      extraHeaders: {
        "X-Ascii-Confirm-Delete": sandboxId,
      },
      allowNotFound: true,
    });
  }

  /**
   * Mints an ephemeral desktop viewer URL for live stage streaming.
   * Never write the returned URL to logs, traces, or AgentRun.trace_url.
   */
  async mintDesktopStream(sandboxId: string): Promise<DesktopStreamResult> {
    const { data } = await this.requestJson("POST", `/sandboxes/${encodeURIComponent(sandboxId)}/desktop`, {
      body: { publicAccess: false },
    });
    const url = readString(data.desktopUrl) ?? readString(data.viewerUrl) ?? readString(data.url);
    if (!url) {
      throw new Error(`Boat desktop stream response for ${sandboxId} did not include a stream URL.`);
    }
    return {
      url,
      expiresInSeconds: readNumber(data.expiresInSeconds) ?? 600,
    };
  }
}
