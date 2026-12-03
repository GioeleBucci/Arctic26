import { fixtureMarketRecords } from "../data/marketField.ts";

interface InsightsDrawerProps {
  open: boolean;
  apiLabel: string;
  onClose: () => void;
}

/**
 * Dedicated slide-over panel for methodology, provenance, and audit details
 * so the main calibration canvas stays completely free of verbose meta text.
 */
export function InsightsDrawer({ open, apiLabel, onClose }: InsightsDrawerProps) {
  if (!open) return null;

  return (
    <div className="drawer-backdrop" role="dialog" aria-modal="true" aria-label="Benchmark insights">
      <div className="drawer">
        <div className="drawer-head">
          <span className="drawer-title">Benchmark Insights &amp; Provenance</span>
          <button type="button" className="drawer-close mono" onClick={onClose}>
            Close ×
          </button>
        </div>

        <div className="drawer-body">
          <section className="drawer-sec">
            <div className="d-kicker mono">METHODOLOGY</div>
            <p className="d-text">
              Autonomous buyer agents run in isolated Boat sandboxes with a budget, a mission, and live web
              search. Prices are fixed before each run and assigned uniformly at random — never tailored to an
              individual agent.
            </p>
            <div className="d-grid mono">
              <div>
                <span>Paraphrase stability</span>
                <strong>5 / 5 held</strong>
              </div>
              <div>
                <span>Test detection</span>
                <strong>0.0%</strong>
              </div>
              <div>
                <span>Mission cost (Verda)</span>
                <strong>€0.03 / agent</strong>
              </div>
              <div>
                <span>Random seed</span>
                <strong>42</strong>
              </div>
            </div>
          </section>

          <section className="drawer-sec">
            <div className="d-kicker mono">MARKET HISTORY (KEENABLE)</div>
            <p className="d-text">
              Competitor launches and pricing snapshots are tracked outside the agent loop and overlaid on the
              timeline afterwards to explain why market cut moved.
            </p>
            <div className="d-records">
              {fixtureMarketRecords.map((rec) => (
                <div key={rec.id} className="d-rec">
                  <div className="mono d-rec-meta">
                    <span>{rec.observed_at.slice(0, 10)}</span>
                    <span>{rec.kind}</span>
                  </div>
                  <div className="d-rec-title">{rec.title}</div>
                  <div className="d-rec-sum">{rec.summary}</div>
                </div>
              ))}
            </div>
          </section>

          <section className="drawer-sec">
            <div className="d-kicker mono">DATA SOURCES &amp; SELF-PRICING</div>
            <div className="d-sources mono">
              <div>
                <span>Swarm runs</span>
                <strong>Fixture (n=120 saved)</strong>
              </div>
              <div>
                <span>Checkout ledger</span>
                <strong>Creem test mode (unverified fixture)</strong>
              </div>
              <div>
                <span>Worker API</span>
                <strong>{apiLabel}</strong>
              </div>
              <div>
                <span>Calibre pricing</span>
                <strong>€9 / 50 missions (chosen by 74% of agents)</strong>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
