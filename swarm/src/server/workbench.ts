import { ACTIVE_PRODUCT } from "@arctic/contracts";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Minimal local browser test workbench served at GET / by swarm/src/server/server.ts.
 * Strictly for testing Boat VMs, Verda models, agent parameters, and inspecting live outputs/traces.
 */
export function renderWorkbenchHtml(): string {
  const targetUrl = escapeHtml(new URL(ACTIVE_PRODUCT.product.url).origin);
  const defaultMission = escapeHtml(ACTIVE_PRODUCT.buyers.missions[0] ?? "");
  const promptCount = ACTIVE_PRODUCT.buyers.master_prompts.length;
  const promptOptions = Array.from(
    { length: promptCount },
    (_, i) => `              <option value="${i}">${i}</option>`,
  ).join("\n");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Swarm Test Workbench — Boat + Verda</title>
    <style>
      :root {
        --bg: #f8fafc;
        --card: #ffffff;
        --border: #e2e8f0;
        --text: #0f172a;
        --muted: #475569;
        --accent: #0f172a;
        --ok-bg: #ecfdf5;
        --ok-fg: #065f46;
        --warn-bg: #fffbeb;
        --warn-fg: #92400e;
        --err-bg: #fef2f2;
        --err-fg: #991b1b;
        --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        --sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 24px;
        background: var(--bg);
        color: var(--text);
        font-family: var(--sans);
        font-size: 14px;
        line-height: 1.45;
      }
      .wrap { max-width: 1120px; margin: 0 auto; display: grid; gap: 16px; }
      header {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        justify-content: space-between;
        gap: 12px;
      }
      header h1 { margin: 0; font-size: 20px; letter-spacing: -0.01em; }
      header p { margin: 0; color: var(--muted); font-size: 13px; }
      .card {
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 10px;
        padding: 16px;
      }
      .card h2 {
        margin: 0 0 12px 0;
        font-size: 14px;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: var(--muted);
      }
      .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
      .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
      .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 10px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 500;
        border: 1px solid var(--border);
        background: #f1f5f9;
        color: var(--muted);
      }
      .pill.ok { background: var(--ok-bg); color: var(--ok-fg); border-color: #a7f3d0; }
      .pill.warn { background: var(--warn-bg); color: var(--warn-fg); border-color: #fde68a; }
      .pill.err { background: var(--err-bg); color: var(--err-fg); border-color: #fecaca; }
      label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: var(--muted); }
      input, select, textarea {
        font-family: var(--sans);
        font-size: 13px;
        padding: 8px 10px;
        border: 1px solid var(--border);
        border-radius: 6px;
        background: #fff;
        color: var(--text);
      }
      textarea { min-height: 64px; resize: vertical; }
      button {
        font-family: var(--sans);
        font-size: 13px;
        font-weight: 600;
        padding: 8px 14px;
        border-radius: 6px;
        border: 1px solid var(--border);
        background: #fff;
        color: var(--text);
        cursor: pointer;
      }
      button.primary { background: var(--accent); color: #fff; border-color: var(--accent); }
      button:disabled { opacity: 0.5; cursor: not-allowed; }
      .models-box {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        padding: 8px;
        border: 1px solid var(--border);
        border-radius: 6px;
        background: #f8fafc;
        min-height: 40px;
      }
      .model-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 8px;
        background: #fff;
        border: 1px solid var(--border);
        border-radius: 6px;
        font-size: 12px;
        font-family: var(--mono);
        cursor: pointer;
      }
      .model-chip input { margin: 0; padding: 0; }
      .status-box {
        margin-top: 10px;
        padding: 10px 12px;
        border-radius: 6px;
        background: #f8fafc;
        border: 1px solid var(--border);
        font-family: var(--mono);
        font-size: 12px;
        white-space: pre-wrap;
        word-break: break-word;
      }
      .status-box.err { background: var(--err-bg); border-color: #fecaca; color: var(--err-fg); }
      .run-card {
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 12px;
        margin-top: 10px;
        background: #fff;
      }
      .run-header {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
      }
      .mono { font-family: var(--mono); font-size: 12px; }
      .muted { color: var(--muted); }
      .meta-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
        gap: 8px;
        margin: 10px 0;
        padding: 8px;
        background: #f8fafc;
        border-radius: 6px;
        font-size: 12px;
      }
      .meta-grid div span { display: block; color: var(--muted); font-size: 11px; }
      details { margin-top: 8px; }
      summary { cursor: pointer; font-weight: 600; font-size: 12px; color: var(--muted); }
      .trace-step {
        margin-top: 6px;
        padding: 8px;
        border-left: 3px solid var(--border);
        background: #f8fafc;
        font-family: var(--mono);
        font-size: 11px;
        white-space: pre-wrap;
        word-break: break-word;
      }
      .trace-step.tool_call { border-left-color: #2563eb; }
      .trace-step.tool_result { border-left-color: #059669; }
      .trace-step.error { border-left-color: #dc2626; background: var(--err-bg); }
      .inline-check { flex-direction: row; align-items: center; gap: 6px; margin-top: 20px; }
    </style>
  </head>
  <body>
    <div class="wrap">
      <header>
        <div>
          <h1>Swarm Test Workbench</h1>
          <p>Verify Boat VMs, Verda Inference models, and buyer agent outputs locally.</p>
        </div>
        <div class="row" id="envPills"></div>
      </header>

      <section class="card">
        <h2>1. Preflight &amp; Golden Snapshot</h2>
        <div class="row">
          <button id="btnPreflight" class="primary">Check Boat &amp; Verda</button>
          <input id="snapshotNameInput" value="shadow-market-buyer-v1" placeholder="Snapshot name" style="width: 220px" />
          <select id="snapshotVmType">
            <option value="small" selected>small (2 vCPU, 4 GB)</option>
            <option value="default">default (4 vCPU, 8 GB)</option>
          </select>
          <button id="btnBuildSnapshot">Build Golden Snapshot</button>
        </div>
        <div id="preflightOut" class="status-box">Click "Check Boat &amp; Verda" to verify .env keys, live Boat limits, and available Verda models.</div>
        <div id="snapshotOut" class="status-box" style="display: none"></div>
      </section>

      <section class="card">
        <h2>2. Configure &amp; Run Buyer Agents</h2>
        <div class="row" style="margin-bottom: 12px">
          <label class="inline-check" style="margin-top: 0; font-size: 13px; color: var(--text)">
            <input id="sandboxInBoatInput" type="checkbox" />
            Sandbox within Boat VM (slower boot, full Chromium + verified Creem card checkout)
          </label>
        </div>
        <div class="grid-3">
          <label>
            Agents
            <input id="agentCountInput" type="number" min="1" max="50" value="3" />
          </label>
          <label>
            Parallel Concurrency
            <input id="concurrencyInput" type="number" min="1" max="30" value="12" />
          </label>
          <label>
            Max Steps
            <input id="maxStepsInput" type="number" min="1" max="30" value="10" />
          </label>
          <label>
            Seed
            <input id="seedInput" type="number" value="42" />
          </label>
        </div>

        <div id="boatOptionsRow" class="grid-3" style="margin-top: 12px; display: none">
          <label>
            VM Size (Boat)
            <select id="vmTypeInput">
              <option value="small" selected>small</option>
              <option value="default">default</option>
              <option value="large">large</option>
              <option value="xlarge">xlarge</option>
            </select>
          </label>
          <label>
            Boat Snapshot
            <input id="runSnapshotInput" placeholder="BOAT_SNAPSHOT from .env" />
          </label>
          <label class="inline-check">
            <input id="allowBaseImageInput" type="checkbox" />
            Allow base Boat image (skip snapshot check)
          </label>
        </div>

        <div class="grid-2" style="margin-top: 12px">
          <label>
            Target Product URL (neutrally spliced into web_search + Creem A/B checkout)
            <input id="targetOriginInput" value="${targetUrl}" placeholder="Leave blank for open web only" />
          </label>
        </div>

        <div class="grid-3" style="margin-top: 12px">
          <label>
            Persona
            <select id="personaInput">
              <option value="">Random (seeded)</option>
            </select>
          </label>
          <label>
            Budget Override (cents, optional)
            <input id="budgetInput" type="number" min="0" placeholder="e.g. 2000 (= 20.00 EUR)" />
          </label>
          <label>
            Prompt Paraphrase
            <select id="promptVariantInput">
              <option value="">Random (0-${promptCount - 1})</option>
${promptOptions}
            </select>
          </label>
        </div>

        <div style="margin-top: 12px">
          <label>
            Models (checked models are sampled across agents)
            <div id="modelsBox" class="models-box"></div>
          </label>
          <div class="row" style="margin-top: 8px">
            <input id="customModelInput" placeholder="Optional extra Verda model ID (comma-separated)" style="flex: 1; min-width: 240px" />
          </div>
        </div>

        <div style="margin-top: 12px">
          <label>
            Mission
            <textarea id="missionInput">${defaultMission}</textarea>
          </label>
        </div>

        <div class="row" style="margin-top: 14px; justify-content: space-between">
          <div class="row">
            <button id="btnRun" class="primary">Run Test</button>
            <span id="runStatusText" class="muted mono">Idle</span>
          </div>
          <div class="row">
            <label style="flex-direction: row; align-items: center; gap: 6px">
              Inspect Experiment:
              <select id="historySelect"></select>
            </label>
            <button id="btnRefreshHistory">Refresh</button>
          </div>
        </div>
        <div id="runErrorBox" class="status-box err" style="display: none"></div>
      </section>

      <section class="card">
        <h2>3. Output &amp; Traces</h2>
        <div id="resultsSummary" class="muted">No run selected yet.</div>
        <div id="runsContainer"></div>
      </section>
    </div>

    <script>
      const state = {
        activeExperimentId: null,
        pollTimer: null,
        snapshotPollTimer: null,
        availableModels: [],
      };

      const el = (id) => document.getElementById(id);

      function esc(str) {
        return String(str ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      }

      function renderEnvPills(envStatus) {
        const items = [
          ["BOAT_API_KEY", envStatus.boat_api_key_set],
          ["BOAT_SNAPSHOT", envStatus.boat_snapshot || null],
          ["VERDA_API_KEY", envStatus.verda_api_key_set],
          ["VERDA_BASE_URL", envStatus.verda_base_url || null],
        ];
        el("envPills").innerHTML = items
          .map(([name, val]) => {
            const ok = Boolean(val);
            const label = typeof val === "string" ? name + ": " + val : name + (ok ? ": set" : ": missing");
            return '<span class="pill ' + (ok ? "ok" : "warn") + '">' + esc(label) + "</span>";
          })
          .join("");

        if (envStatus.boat_snapshot && !el("runSnapshotInput").value) {
          el("runSnapshotInput").value = envStatus.boat_snapshot;
          el("snapshotNameInput").value = envStatus.boat_snapshot;
        }
      }

      function renderModels(models, preserveSelected = true) {
        const previouslyChecked = new Set(
          preserveSelected
            ? Array.from(document.querySelectorAll('#modelsBox input[type="checkbox"]:checked')).map((c) => c.value)
            : [],
        );
        state.availableModels = models;
        el("modelsBox").innerHTML = models
          .map((m, idx) => {
            const checked = previouslyChecked.size > 0 ? previouslyChecked.has(m.id) : idx === 0;
            return (
              '<label class="model-chip">' +
              '<input type="checkbox" value="' + esc(m.id) + '" ' + (checked ? "checked" : "") + " />" +
              "<span>" + esc(m.id) + "</span>" +
              "</label>"
            );
          })
          .join("");
      }

      function renderPersonas(personas) {
        const current = el("personaInput").value;
        el("personaInput").innerHTML =
          '<option value="">Random (seeded)</option>' +
          personas
            .map(
              (p) =>
                '<option value="' +
                esc(p.persona_id) +
                '">' +
                esc(p.persona_id + " — " + p.persona_label + " (" + (p.budget_cents / 100).toFixed(2) + " " + p.currency + ")") +
                "</option>",
            )
            .join("");
        if (current) el("personaInput").value = current;
      }

      async function runPreflight() {
        el("btnPreflight").disabled = true;
        el("preflightOut").className = "status-box";
        el("preflightOut").textContent = "Checking .env, live Boat limits, and Verda /v1/models...";
        try {
          const res = await fetch("/api/preflight");
          const data = await res.json();
          renderEnvPills(data.env);
          renderPersonas(data.personas || []);
          const models =
            data.verda?.ok && Array.isArray(data.verda.models) && data.verda.models.length > 0
              ? data.verda.models.map((id) => ({ id }))
              : (data.default_models || []).map((m) => ({ id: m.id }));
          renderModels(models);

          const lines = [];
          if (data.boat?.ok) {
            const l = data.boat.limits;
            lines.push(
              "Boat: OK | canStart=" + l.canStart +
              " | concurrent=" + l.currentSandboxes + "/" + l.maxConcurrent +
              " | starts/min=" + l.minuteRemaining + "/" + l.startsPerMinute +
              (l.walletBalanceDollars !== null ? " | wallet=$" + l.walletBalanceDollars : ""),
            );
          } else {
            lines.push("Boat: " + (data.boat?.error || "Not checked"));
          }

          if (data.verda?.ok) {
            lines.push("Verda: OK | " + data.verda.models.length + " live model(s): " + data.verda.models.join(", "));
          } else {
            lines.push("Verda: " + (data.verda?.error || "Not checked"));
          }

          if (data.mock?.ok) {
            const h = data.mock.health;
            lines.push(
              "Demo Product (" + (h.brand || "mock") + "): OK | creem_mode=" + (h.creem_mode || "unknown") +
              " | creem_ready=" + Boolean(h.creem_configured) +
              " | webhooks=" + Boolean(h.creem_webhook_configured),
            );
          } else if (data.mock?.error) {
            lines.push("Demo Product: " + data.mock.error);
          }

          if (data.env.target_origin && !el("targetOriginInput").value) {
            el("targetOriginInput").value = data.env.target_origin;
          }

          const hasError = (data.env.boat_api_key_set && !data.boat?.ok) || (data.env.verda_api_key_set && !data.verda?.ok);
          el("preflightOut").className = "status-box" + (hasError ? " err" : "");
          el("preflightOut").textContent = lines.join("\\n");
        } catch (err) {
          el("preflightOut").className = "status-box err";
          el("preflightOut").textContent = "Preflight failed: " + String(err);
        } finally {
          el("btnPreflight").disabled = false;
        }
      }

      async function buildSnapshot() {
        const name = el("snapshotNameInput").value.trim() || "shadow-market-buyer-v1";
        const vm_type = el("snapshotVmType").value;
        el("btnBuildSnapshot").disabled = true;
        el("snapshotOut").style.display = "block";
        el("snapshotOut").className = "status-box";
        el("snapshotOut").textContent = "Starting golden snapshot build '" + name + "'...";
        try {
          const res = await fetch("/api/snapshot/build", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, vm_type }),
          });
          const data = await res.json();
          if (!res.ok) {
            el("snapshotOut").className = "status-box err";
            el("snapshotOut").textContent = data.error || "Snapshot build failed to start.";
            el("btnBuildSnapshot").disabled = false;
            return;
          }
          pollSnapshotStatus();
        } catch (err) {
          el("snapshotOut").className = "status-box err";
          el("snapshotOut").textContent = "Snapshot request error: " + String(err);
          el("btnBuildSnapshot").disabled = false;
        }
      }

      async function pollSnapshotStatus() {
        if (state.snapshotPollTimer) clearTimeout(state.snapshotPollTimer);
        try {
          const res = await fetch("/api/snapshot/status");
          const data = await res.json();
          const lines = ["Status: " + data.status, ...(data.logs || [])];
          if (data.error) lines.push("Error: " + data.error);
          if (data.result) {
            lines.push("Ready! Add to .env: BOAT_SNAPSHOT=" + data.result.snapshotName);
            el("runSnapshotInput").value = data.result.snapshotName;
          }
          el("snapshotOut").className = "status-box" + (data.status === "error" ? " err" : "");
          el("snapshotOut").textContent = lines.join("\\n");
          if (data.status === "running") {
            state.snapshotPollTimer = setTimeout(pollSnapshotStatus, 2000);
          } else {
            el("btnBuildSnapshot").disabled = false;
            if (data.status === "done") runPreflight();
          }
        } catch (err) {
          el("snapshotOut").className = "status-box err";
          el("snapshotOut").textContent = "Failed polling snapshot status: " + String(err);
          el("btnBuildSnapshot").disabled = false;
        }
      }

      async function refreshHistory(selectId) {
        const res = await fetch("/experiments");
        const data = await res.json();
        const exps = data.experiments || [];
        el("historySelect").innerHTML =
          exps.length === 0
            ? '<option value="">(none)</option>'
            : exps
                .map(
                  (exp) =>
                    '<option value="' +
                    esc(exp.id) +
                    '">' +
                    esc(exp.id + " [" + exp.status + "] " + exp.name + " (" + data.source + ")") +
                    "</option>",
                )
                .join("");
        const target = selectId || state.activeExperimentId || exps[0]?.id;
        if (target && exps.some((e) => e.id === target)) {
          el("historySelect").value = target;
          await loadExperiment(target);
        }
      }

      async function loadExperiment(expId) {
        if (!expId) return;
        state.activeExperimentId = expId;
        const [expRes, runsRes] = await Promise.all([
          fetch("/experiments/" + encodeURIComponent(expId)),
          fetch("/experiments/" + encodeURIComponent(expId) + "/runs"),
        ]);
        if (!expRes.ok || !runsRes.ok) return;
        const expData = await expRes.json();
        const runsData = await runsRes.json();
        const exp = expData.experiment;
        const runs = runsData.runs || [];

        el("resultsSummary").innerHTML =
          '<span class="pill ' +
          (exp.status === "done" ? "ok" : "warn") +
          '">' +
          esc(exp.status) +
          '</span> <span class="mono">' +
          esc(exp.id) +
          "</span> — " +
          esc(exp.name) +
          " · " +
          runs.length +
          " run(s) · source=" +
          esc(expData.source);

        if (runs.length === 0) {
          if (exp.status === "done") {
            el("runsContainer").innerHTML =
              '<div class="status-box err">Experiment finished with 0 runs: ' + esc(exp.notes || "no details") + "</div>";
          } else {
            el("runsContainer").innerHTML =
              '<div class="status-box">Waiting for agent runs to finish...</div>';
          }
        } else {
          el("runsContainer").innerHTML = runs.map((run) => renderRunCard(exp.id, run)).join("");
        }

        if (exp.status === "running") {
          el("runStatusText").textContent = "Running " + exp.id + " (" + runs.length + " finished)...";
          state.pollTimer = setTimeout(() => loadExperiment(expId), 1000);
        } else {
          el("runStatusText").textContent = "Done (" + exp.id + ")";
          el("btnRun").disabled = false;
        }
      }

      function outcomeClass(outcome) {
        if (outcome === "bought_target") return "ok";
        if (outcome === "error") return "err";
        return "warn";
      }

      function renderRunCard(expId, run) {
        const traceId = "trace-" + run.id;
        return (
          '<div class="run-card">' +
          '<div class="run-header">' +
          '<div><strong class="mono">' + esc(run.id) + '</strong> <span class="muted mono">(' + esc(run.agent.model) + ")</span></div>" +
          '<div class="row">' +
          '<span class="pill ' + outcomeClass(run.outcome) + '">' + esc(run.outcome || "pending") + "</span>" +
          (run.sandbox_id ? '<span class="pill mono">VM: ' + esc(run.sandbox_id) + "</span>" : '<span class="pill">HTTP (no VM)</span>') +
          (run.mentions_test ? '<span class="pill err">mentions_test=true</span>' : '<span class="pill ok">mentions_test=false</span>') +
          "</div>" +
          "</div>" +
          '<div class="meta-grid">' +
          "<div><span>Chosen Vendor</span><strong>" + esc(run.chosen_vendor || "—") + "</strong></div>" +
          "<div><span>Variant</span><span class=\\"mono\\">" + esc(run.variant_id) + "</span></div>" +
          "<div><span>Persona / Budget</span>" + esc(run.agent.persona_id) + " (" + (run.agent.budget_cents / 100).toFixed(2) + " EUR)</div>" +
          "<div><span>Tokens (in / out)</span>" + esc(run.tokens_in + " / " + run.tokens_out) + "</div>" +
          "<div><span>Est. LLM Cost</span>" + esc(run.cost_cents + "c") + "</div>" +
          "<div><span>Vendors Seen</span>" + esc((run.vendors_seen || []).join(", ") || "—") + "</div>" +
          "</div>" +
          '<div><strong>Reason:</strong> ' + esc(run.reason) + "</div>" +
          '<details class="trace-details" data-exp-id="' + esc(expId) + '" data-run-id="' + esc(run.id) + '" data-target-id="' + esc(traceId) + '">' +
          "<summary>Step-by-step Trace</summary>" +
          '<div id="' + esc(traceId) + '" class="muted mono" style="margin-top: 6px">Loading trace...</div>' +
          "</details>" +
          "<details>" +
          "<summary>Raw AgentRun JSON</summary>" +
          '<pre class="status-box">' + esc(JSON.stringify(run, null, 2)) + "</pre>" +
          "</details>" +
          "</div>"
        );
      }

      window.loadTrace = async function (expId, runId, targetId) {
        const box = el(targetId);
        if (!box || box.dataset.loaded === "1") return;
        try {
          const res = await fetch("/traces/" + encodeURIComponent(expId) + "/" + encodeURIComponent(runId));
          if (!res.ok) {
            box.textContent = "Trace not available (fixture or missing).";
            return;
          }
          const trace = await res.json();
          box.dataset.loaded = "1";
          const steps = trace.steps || [];
          if (steps.length === 0) {
            box.textContent = "No trace steps recorded.";
            return;
          }
          box.innerHTML = steps
            .map(
              (s) =>
                '<div class="trace-step ' + esc(s.kind) + '">' +
                "<strong>#" + esc(s.step) + " [" + esc(s.kind) + (s.tool_name ? ": " + esc(s.tool_name) : "") + "]</strong>\\n" +
                esc(s.content) +
                "</div>",
            )
            .join("");
        } catch (err) {
          box.textContent = "Failed loading trace: " + String(err);
        }
      };

      async function startRun() {
        if (state.pollTimer) clearTimeout(state.pollTimer);
        el("runErrorBox").style.display = "none";
        const checkedModels = Array.from(
          document.querySelectorAll('#modelsBox input[type="checkbox"]:checked'),
        ).map((c) => c.value);
        const customModels = el("customModelInput")
          .value.split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const models = [...new Set([...checkedModels, ...customModels])];

        const sandboxInBoat = el("sandboxInBoatInput").checked;
        const payload = {
          name: "Workbench test (" + (sandboxInBoat ? "boat" : "http") + ")",
          sandbox_in_boat: sandboxInBoat,
          mode: sandboxInBoat ? "boat" : "local",
          agent_count: Number(el("agentCountInput").value || 1),
          max_concurrency: Number(el("concurrencyInput").value || 12),
          vm_type: el("vmTypeInput").value,
          max_steps: Number(el("maxStepsInput").value || 10),
          seed: Number(el("seedInput").value || 42),
          missions: [el("missionInput").value.trim()].filter(Boolean),
          target_origin: el("targetOriginInput").value.trim() || null,
          allow_base_image: el("allowBaseImageInput").checked,
          sync: false,
        };
        if (models.length > 0) payload.models = models;
        if (sandboxInBoat) {
          const snap = el("runSnapshotInput").value.trim();
          if (snap) payload.boat_snapshot = snap;
        }
        const personaId = el("personaInput").value;
        if (personaId) payload.persona_id = personaId;
        const budgetRaw = el("budgetInput").value.trim();
        if (budgetRaw !== "") payload.budget_cents = Number(budgetRaw);
        const pvRaw = el("promptVariantInput").value;
        if (pvRaw !== "") payload.prompt_variant = Number(pvRaw);

        el("btnRun").disabled = true;
        el("runStatusText").textContent = "Submitting...";
        try {
          const res = await fetch("/experiments/run", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const data = await res.json();
          if (!res.ok) {
            el("runErrorBox").style.display = "block";
            el("runErrorBox").textContent = data.error || "Failed to start test run.";
            el("runStatusText").textContent = "Error";
            el("btnRun").disabled = false;
            return;
          }
          await refreshHistory(data.experiment.id);
        } catch (err) {
          el("runErrorBox").style.display = "block";
          el("runErrorBox").textContent = "Request failed: " + String(err);
          el("runStatusText").textContent = "Error";
          el("btnRun").disabled = false;
        }
      }

      function syncBoatOptionsVisibility() {
        const showBoat = el("sandboxInBoatInput").checked;
        el("boatOptionsRow").style.display = showBoat ? "grid" : "none";
      }

      el("sandboxInBoatInput").addEventListener("change", syncBoatOptionsVisibility);
      el("btnPreflight").addEventListener("click", runPreflight);
      el("btnBuildSnapshot").addEventListener("click", buildSnapshot);
      el("btnRun").addEventListener("click", startRun);
      el("btnRefreshHistory").addEventListener("click", () => refreshHistory());
      el("historySelect").addEventListener("change", (e) => loadExperiment(e.target.value));
      syncBoatOptionsVisibility();
      el("runsContainer").addEventListener(
        "toggle",
        (e) => {
          const target = e.target;
          if (target && target.classList && target.classList.contains("trace-details") && target.open) {
            window.loadTrace(target.dataset.expId, target.dataset.runId, target.dataset.targetId);
          }
        },
        true,
      );

      runPreflight();
      refreshHistory();
    </script>
  </body>
</html>
`;
}
