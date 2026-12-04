/**
 * Runs ONE buyer agent on this machine against the live target, publishes its live state to the
 * local realtime server, and prints each state as it arrives. A quick end-to-end check of the
 * protocol without Boat or the dashboard. Usage: `mise run local:agent` (needs `mise run local` or
 * `pnpm --filter @arctic/realtime dev` running, and VERDA_API_KEY in .env).
 */
import { existsSync, readFileSync } from "node:fs";
import { LIVE_PARTY, LiveServerMessage } from "@arctic/contracts";
import { liveRoomUrl } from "../orchestrator/live.ts";
import { DEFAULT_TARGET_ORIGIN } from "../orchestrator/mock-client.ts";
import { createExperiment, runExperiment } from "../orchestrator/scheduler.ts";

const envPath = new URL("../../../.env", import.meta.url);
const devVarsPath = new URL("../../../realtime/.dev.vars", import.meta.url);

function readEnv(url: URL): Record<string, string> {
  if (!existsSync(url)) return {};
  return Object.fromEntries(
    readFileSync(url, "utf8")
      .split("\n")
      .map((line) => /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => [m[1] as string, (m[2] ?? "").replace(/^["']|["']$/g, "")]),
  );
}

const env = { ...readEnv(envPath), ...process.env } as Record<string, string | undefined>;
const verdaApiKey = env.VERDA_API_KEY ?? "";
if (!verdaApiKey) {
  console.error("VERDA_API_KEY is missing. Add it to .env.");
  process.exit(1);
}
const realtimeUrl = env.REALTIME_URL ?? "http://127.0.0.1:1999";
const ingestKey = env.REALTIME_INGEST_KEY ?? readEnv(devVarsPath).REALTIME_INGEST_KEY ?? "local-dev-key";
const browserMode = process.argv.includes("--browser") ? "playwright" : "http";

const experiment = createExperiment({ name: "Local single agent", seed: Math.floor(Date.now() % 1_000_000) });
const roomUrl = liveRoomUrl(realtimeUrl, experiment.id);
console.log(`Room: ${roomUrl}`);
console.log(`Watch: ${realtimeUrl.replace(/^http/, "ws")}/parties/${LIVE_PARTY}/${experiment.id}\n`);

const socket = new WebSocket(roomUrl.replace(/^http/, "ws"));
socket.addEventListener("message", (event) => {
  const parsed = LiveServerMessage.safeParse(JSON.parse(String(event.data)));
  if (!parsed.success || parsed.data.type !== "agent.state") return;
  const s = parsed.data.state;
  const lean = s.inclination.vendor
    ? `${s.inclination.vendor}${s.inclination.is_target ? " (target)" : ""} ${Math.round(s.inclination.conviction * 100)}% [${s.inclination.source}]`
    : "no leaning yet";
  console.log(
    `${s.phase.padEnd(9)} step ${String(s.step).padStart(2)}/${s.max_steps} · ${lean} · ${s.last_action ?? ""}`,
  );
});
await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));

const result = await runExperiment({
  experiment,
  mode: "local",
  agentCount: 1,
  verdaApiKey,
  targetOrigin: env.MOCK_API_URL || DEFAULT_TARGET_ORIGIN,
  mockAdminKey: env.MOCK_ADMIN_KEY,
  browserMode,
  headless: true,
  maxSteps: 16,
  live: { realtimeUrl, ingestKey },
  localRunnerOptions: {},
});

const run = result.runs[0];
console.log(
  `\nOutcome: ${run?.outcome ?? "none"} · vendor: ${run?.chosen_vendor ?? "-"} · checkout: ${run?.checkout_path ?? "-"}`,
);
console.log(`Reason: ${run?.reason ?? ""}`);
socket.close();
