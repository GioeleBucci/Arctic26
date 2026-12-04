import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const swarmRoot = fileURLToPath(new URL("../", import.meta.url));
const agentDir = join(swarmRoot, "src", "agent");
const outPath = join(swarmRoot, "worker", "agent-bundle.json");
const files = ["config.ts", "llm.ts", "tools.ts", "live.ts", "runner.ts"];

const entries = files.map((filename) => ({
  filename,
  content: readFileSync(join(agentDir, filename), "utf8"),
}));

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(entries, null, 2)}\n`, "utf8");
console.log(`Generated ${outPath} (${entries.length} agent files)`);
