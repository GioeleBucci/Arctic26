import { pathToFileURL } from "node:url";
import { BoatClient, type BoatVmType } from "./client.ts";

export interface BuildSnapshotOptions {
  client: BoatClient;
  snapshotName?: string;
  vmType?: BoatVmType;
  log?: (line: string) => void;
}

export interface BuildSnapshotResult {
  snapshotName: string;
  builderSandboxId: string;
  nodeVersion: string;
  deleted: boolean;
}

const DEFAULT_SNAPSHOT_NAME = "shadow-market-buyer-v1";

/**
 * Provisioning script run inside a clean Ubuntu 24.04 Boat VM.
 * Installs Node 24, Playwright, and Chromium OS deps with zero secrets on disk.
 */
export const GOLDEN_PROVISION_SCRIPT = [
  "set -euo pipefail",
  "export DEBIAN_FRONTEND=noninteractive",
  "NODE_MAJOR=0",
  'if command -v node >/dev/null 2>&1; then NODE_MAJOR="$(node -p \'process.versions.node.split(".")[0]\')"; fi',
  'if [ "$NODE_MAJOR" -lt 24 ]; then',
  "  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -",
  "  sudo apt-get install -y nodejs",
  "fi",
  "mkdir -p /home/user/buyer-agent",
  "cd /home/user/buyer-agent",
  "cat > package.json <<'EOF'",
  "{",
  '  "name": "buyer-agent-runtime",',
  '  "private": true,',
  '  "type": "module"',
  "}",
  "EOF",
  "npm install --no-audit --no-fund playwright",
  "npx playwright install chromium",
  "sudo npx playwright install-deps chromium || true",
  "node -v",
].join("\n");

export const GOLDEN_VERIFY_SCRIPT = [
  "set -euo pipefail",
  "cd /home/user/buyer-agent",
  "node --input-type=module -e '",
  '  import { chromium } from "playwright";',
  '  const res = await fetch("https://example.com");',
  '  if (!res.ok) throw new Error("Outbound HTTPS failed: " + res.status);',
  "  let headful = Boolean(process.env.DISPLAY);",
  "  let browser;",
  "  try {",
  '    browser = await chromium.launch({ headless: !headful, args: ["--no-sandbox"] });',
  "  } catch {",
  "    headful = false;",
  '    browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });',
  "  }",
  "  const page = await browser.newPage();",
  '  await page.goto("https://example.com", { waitUntil: "domcontentloaded", timeout: 20000 });',
  "  const title = await page.title();",
  "  await browser.close();",
  "  console.log(JSON.stringify({ node: process.version, display: process.env.DISPLAY ?? null, headful, title }));",
  "'",
].join("\n");

export async function buildGoldenSnapshot(options: BuildSnapshotOptions): Promise<BuildSnapshotResult> {
  const log = options.log ?? ((line: string) => console.log(line));
  const snapshotName = options.snapshotName ?? DEFAULT_SNAPSHOT_NAME;
  const vmType = options.vmType ?? "small";

  log(`Creating clean ${vmType} Boat builder sandbox (noEnv: true)...`);
  // Omit `network` to use Boat's default open outbound internet policy.
  const sandboxes = await options.client.createSandboxes({
    type: vmType,
    count: 1,
    noEnv: true,
    ttlSeconds: 3600,
  });
  const builder = sandboxes[0];
  if (!builder) {
    throw new Error("Boat did not return a builder sandbox.");
  }

  let savedName = snapshotName;
  let nodeVersion = "unknown";
  try {
    log(`Waiting for builder sandbox ${builder.id} to become ready...`);
    await options.client.waitUntilReady(builder.id);

    log(`Installing Node 24 + Playwright Chromium in ${builder.id}...`);
    const provision = await options.client.runCommand(builder.id, {
      command: GOLDEN_PROVISION_SCRIPT,
      timeoutSeconds: 600,
    });
    if (!provision.ok) {
      const stderr = provision.stderr.slice(0, 500);
      throw new Error(`Snapshot provisioning failed (exit ${String(provision.exitCode)}): ${stderr}`);
    }

    log(`Verifying Chromium launch and open internet inside ${builder.id}...`);
    const verify = await options.client.runCommand(builder.id, {
      command: GOLDEN_VERIFY_SCRIPT,
      env: { DISPLAY: ":0" },
      timeoutSeconds: 120,
    });
    if (!verify.ok) {
      throw new Error(
        `Snapshot verification failed (exit ${String(verify.exitCode)}): ${verify.stderr.slice(0, 500)}`,
      );
    }

    nodeVersion = provision.stdout.trim().split("\n").at(-1) ?? "unknown";
    log(`Saving golden snapshot '${snapshotName}' from ${builder.id}...`);
    const saved = await options.client.createSavedSnapshot(builder.id, snapshotName);
    savedName = saved.name;
    if (saved.status !== "ready") {
      log(`Waiting for Boat to finish archiving snapshot '${savedName}' (status=${saved.status})...`);
      await options.client.waitForSavedSnapshot(savedName);
    }
  } finally {
    log(`Deleting builder sandbox ${builder.id}...`);
    await options.client.deleteSandbox(builder.id);
  }

  return {
    snapshotName: savedName,
    builderSandboxId: builder.id,
    nodeVersion,
    deleted: true,
  };
}

function parseCliFlag(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  return args[index + 1];
}

async function main(): Promise<void> {
  const apiKey = process.env.BOAT_API_KEY;
  if (!apiKey) {
    console.error("Missing BOAT_API_KEY in environment. Run `boat login` and add BOAT_API_KEY to .env.");
    process.exitCode = 1;
    return;
  }
  const args = process.argv.slice(2);
  const snapshotName = parseCliFlag(args, "--name") ?? process.env.BOAT_SNAPSHOT ?? DEFAULT_SNAPSHOT_NAME;
  const vmTypeArg = parseCliFlag(args, "--type") ?? "small";
  if (vmTypeArg !== "small" && vmTypeArg !== "default" && vmTypeArg !== "large" && vmTypeArg !== "xlarge") {
    console.error(`Invalid --type '${vmTypeArg}'. Expected small, default, large, or xlarge.`);
    process.exitCode = 1;
    return;
  }

  const client = new BoatClient({ apiKey });
  const result = await buildGoldenSnapshot({
    client,
    snapshotName,
    vmType: vmTypeArg,
  });
  console.log("");
  console.log(`Golden snapshot ready: ${result.snapshotName}`);
  console.log(`Add to .env: BOAT_SNAPSHOT=${result.snapshotName}`);
}

const isMain =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  await main();
}
