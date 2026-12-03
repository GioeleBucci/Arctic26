import { useState } from "react";
import { fixtureAgentRuns, fixtureExperiments, fixturePurchases } from "../data/marketField.ts";

interface SimulationViewProps {
  onBackToMap: () => void;
}

/**
 * /simulation — Dedicated orchestration surface for launching and observing the real
 * Boat buyer-agent swarm against the mock product (LumenFrame + Creem test mode).
 *
 * Intentionally decoupled from the real-time exploration map on `/` so live sandbox
 * latency never degrades the 60fps interactive price topography.
 */
export function SimulationView({ onBackToMap }: SimulationViewProps) {
  const experiment = fixtureExperiments[0];
  const [agentCount, setAgentCount] = useState<number>(10);
  const [seed, setSeed] = useState<number>(experiment?.seed ?? 42);
  const [targetUrl, setTargetUrl] = useState<string>("https://generative.derewah.workers.dev");
  const [runStatus, setRunStatus] = useState<"ready" | "queued">("ready");

  function handleLaunch() {
    setRunStatus("queued");
  }

  return (
    <main className="sim-page">
      <div className="sim-head">
        <div>
          <div className="sim-kicker mono">BOAT SANDBOX SWARM · MOCK + CREEM TEST MODE</div>
          <h1>Swarm Simulation Runner</h1>
        </div>
        <div className="sim-head-actions mono">
          <span className="sim-badge">FIXTURE · RUNNER HOOK READY</span>
          <button type="button" className="ghost-btn" onClick={onBackToMap}>
            ← Price Map
          </button>
        </div>
      </div>

      <div className="sim-grid">
        {/* LEFT: Boat Swarm Launch Config */}
        <section className="sim-panel">
          <div className="sim-panel-title mono">01 · EXPERIMENT CONFIGURATION</div>

          <div className="sim-field">
            <label htmlFor="sim-target" className="mono">
              TARGET PRODUCT (MOCK)
            </label>
            <input
              id="sim-target"
              type="url"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              className="sim-input mono"
            />
          </div>

          <div className="sim-row-2">
            <div className="sim-field">
              <label htmlFor="sim-agents" className="mono">
                LIVE BOAT AGENTS
              </label>
              <select
                id="sim-agents"
                value={agentCount}
                onChange={(e) => setAgentCount(Number(e.target.value))}
                className="sim-input mono"
              >
                <option value={10}>10 agents (stage live)</option>
                <option value={30}>30 agents</option>
                <option value={100}>100 agents (full grid)</option>
              </select>
            </div>

            <div className="sim-field">
              <label htmlFor="sim-seed" className="mono">
                RANDOM SEED
              </label>
              <input
                id="sim-seed"
                type="number"
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value))}
                className="sim-input mono"
              />
            </div>
          </div>

          <div className="sim-subhead mono">FIXED-PRICE VARIANTS ({experiment?.id ?? "exp_demo1"})</div>
          <div className="sim-variants">
            {(experiment?.variants ?? []).map((v) => (
              <div key={v.id} className="sim-var-row">
                <div>
                  <div className="sv-label">{v.label}</div>
                  <div className="sv-meta mono">
                    {v.pricing_model} · €{(v.price_cents / 100).toFixed(2)} ·{" "}
                    {v.creem_product_id ?? "creem_product pending"}
                  </div>
                </div>
                <span className="sv-id mono">{v.id}</span>
              </div>
            ))}
          </div>

          <button type="button" className="sim-launch-btn mono" onClick={handleLaunch}>
            {runStatus === "queued"
              ? `Swarm queued (${agentCount} Boat sandboxes · seed ${seed})`
              : `Start ${agentCount}-agent Boat swarm →`}
          </button>

          {runStatus === "queued" ? (
            <div className="sim-notice mono">
              Awaiting live Boat runner endpoint (`POST /api/simulation/start`). Showing validated
              @arctic/contracts fixtures below until wired.
            </div>
          ) : null}
        </section>

        {/* RIGHT: Live AgentRun Traces & Creem Purchase Webhooks */}
        <section className="sim-panel">
          <div className="sim-panel-title mono">02 · BOAT AGENT RUNS &amp; CREEM WEBHOOKS</div>

          <div className="sim-subhead mono">AGENT RUNS ({fixtureAgentRuns.length} FIXTURE ROWS)</div>
          <div className="sim-table">
            {fixtureAgentRuns.map((run) => (
              <div key={run.id} className="sim-trace">
                <div className="st-top mono">
                  <span>
                    {run.id} · {run.agent.model} · paraphrase #{run.agent.prompt_variant}
                  </span>
                  <span className={run.outcome === "bought_target" ? "is-high" : "is-low"}>
                    {run.outcome ?? "running"}
                  </span>
                </div>
                <div className="st-mission">{run.mission}</div>
                <div className="st-reason">“{run.reason}”</div>
                <div className="st-foot mono">
                  <span>Vendor: {run.chosen_vendor ?? "none"}</span>
                  <span>Mentions test: {run.mentions_test ? "YES" : "NO"}</span>
                  <span>Cost: €{(run.cost_cents / 100).toFixed(2)}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="sim-subhead mono" style={{ marginTop: "20px" }}>
            CREEM PURCHASES ({fixturePurchases.length} FIXTURE ROWS)
          </div>
          <div className="sim-table">
            {fixturePurchases.map((pur) => (
              <div key={pur.id} className="sim-purchase mono">
                <div>
                  <strong>{pur.id}</strong> · {pur.creem_checkout_id}
                </div>
                <div>
                  €{(pur.amount_cents / 100).toFixed(2)} {pur.currency} · {pur.units_used} units used
                </div>
                <span className={pur.verified ? "is-high" : "sim-unverified"}>
                  {pur.verified ? "WEBHOOK VERIFIED" : "UNVERIFIED FIXTURE"}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
