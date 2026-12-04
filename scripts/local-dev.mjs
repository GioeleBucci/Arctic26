#!/usr/bin/env node
// Starts the whole stack on this machine: realtime rooms, the swarm server (local agents only)
// and the dashboard. Docs: .cursor/skills/local-dev/SKILL.md. Run with `mise run local`.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOCAL_INGEST_KEY = "local-dev-key";
const REALTIME_URL = "http://127.0.0.1:1999";

function readEnvFile(path) {
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (match) out[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

const env = { ...readEnvFile(join(root, ".env")), ...process.env };
if (!env.VERDA_API_KEY) {
  console.error("VERDA_API_KEY is missing. Add it to .env: the local agent and its judge run on Verda.");
  process.exit(1);
}

// The realtime Worker reads its ingest key from .dev.vars (git-ignored).
const devVars = join(root, "realtime", ".dev.vars");
if (!existsSync(devVars) || !readFileSync(devVars, "utf8").includes("REALTIME_INGEST_KEY=")) {
  writeFileSync(devVars, `REALTIME_INGEST_KEY=${LOCAL_INGEST_KEY}\n`);
}
const ingestKey = readEnvFile(devVars).REALTIME_INGEST_KEY || LOCAL_INGEST_KEY;

// The dashboard Worker reads the live room for its run estimate; locally that is port 1999.
const dashboardVars = join(root, "dashboard", ".dev.vars");
const dashboardVarsText = existsSync(dashboardVars) ? readFileSync(dashboardVars, "utf8") : "";
if (!dashboardVarsText.includes("REALTIME_URL=")) {
  writeFileSync(dashboardVars, `${dashboardVarsText}REALTIME_URL=${REALTIME_URL}\n`);
}

// The dashboard's persistent run lives in local D1; apply migrations so /api/run works.
spawnSync("pnpm", ["--filter", "@arctic/dashboard", "db:migrate:local"], { cwd: root, stdio: "ignore" });

const services = [
  { name: "realtime", color: 35, cmd: "pnpm", args: ["--filter", "@arctic/realtime", "dev"], env: {} },
  {
    name: "swarm",
    color: 33,
    cmd: "node",
    args: ["swarm/src/server/server.ts"],
    env: { SWARM_LOCAL_ONLY: "1", SWARM_LOCAL_MAX_AGENTS: "1", REALTIME_URL, REALTIME_INGEST_KEY: ingestKey },
  },
  {
    name: "dashboard",
    color: 36,
    cmd: "pnpm",
    args: ["--filter", "@arctic/dashboard", "dev"],
    env: { VITE_REALTIME_URL: REALTIME_URL },
  },
];

const children = [];
for (const svc of services) {
  const child = spawn(svc.cmd, svc.args, {
    cwd: root,
    env: { ...env, ...svc.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const prefix = `\x1b[${svc.color}m${svc.name.padEnd(9)}\x1b[0m│ `;
  const pipe = (stream) =>
    stream.on("data", (chunk) => {
      for (const line of String(chunk).split("\n"))
        if (line.trim()) process.stdout.write(`${prefix}${line}\n`);
    });
  pipe(child.stdout);
  pipe(child.stderr);
  child.on("exit", (code) => {
    process.stdout.write(`${prefix}exited (${code ?? "signal"})\n`);
    shutdown(code ?? 1);
  });
  children.push(child);
}

console.log(
  [
    "",
    "  Dashboard  http://localhost:5173  (pick 1 agent, set your cost, release)",
    `  Realtime   ${REALTIME_URL}/parties/swarm-room/<experiment_id>`,
    "  Swarm      http://127.0.0.1:4002  (local agents only, max 1)",
    "  Ctrl-C stops everything.",
    "",
  ].join("\n"),
);

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 500);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
