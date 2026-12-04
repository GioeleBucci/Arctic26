import type { AgentLiveState, CheckoutStage, Variant } from "@arctic/contracts";
import { isPaymentProvider, matchCompetitorId, pipelinePhase } from "../data/liveAggregate.ts";
import type { ResolvedCompetitor } from "../data/marketField.ts";
import { CURRENCY_SYMBOL, formatPerUnit, TARGET_NAME_RE, UNIT } from "../data/product.ts";

const STAGES: Array<{ id: CheckoutStage; label: string }> = [
  { id: "requesting", label: "Request" },
  { id: "details", label: "Details" },
  { id: "payment", label: "Card" },
  { id: "processing", label: "Processing" },
  { id: "paid", label: "Paid" },
];

const PHASE_LABEL: Record<ReturnType<typeof pipelinePhase>, string> = {
  searching: "SEARCHING",
  comparing: "COMPARING",
  considering: "CONSIDERING",
  buying: "BUYING",
  confirmed: "CONFIRMED",
  rebuying: "RE-BUYING",
  rival: "CHOSE A RIVAL",
  error: "STOPPED",
};

export function shortModel(model: string): string {
  return model.split("/").pop() ?? model;
}

/** The vendors an agent is weighing, without payment processors, as the agent names them. */
export function comparedVendors(a: AgentLiveState): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of a.considering) {
    const key = v.toLowerCase();
    if (isPaymentProvider(v) || seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

/** One line for the hover card: what the agent is doing right now. */
export function agentHeadline(a: AgentLiveState): string {
  const phase = pipelinePhase(a);
  const lean = isPaymentProvider(a.inclination.vendor) ? null : a.inclination.vendor;
  switch (phase) {
    case "searching":
      return a.last_action ?? "Searching";
    case "comparing": {
      const vendors = comparedVendors(a);
      return vendors.length > 0
        ? `Comparing ${vendors.slice(0, 3).join(", ")}`
        : (a.last_action ?? "Reading");
    }
    case "considering":
      return lean
        ? `Considering ${lean} · ${Math.round(a.inclination.conviction * 100)}%`
        : "Weighing the options";
    case "buying":
      return `Checkout${lean ? ` on ${lean}` : ""}${a.checkout_stage ? ` · ${a.checkout_stage}` : ""}`;
    case "confirmed":
    case "rival":
      return `Bought ${a.chosen_vendor ?? lean ?? "a vendor"}`;
    case "error":
      return a.last_action ?? "Stopped";
    default:
      return a.last_action ?? "";
  }
}

function VendorRow({ name, competitors }: { name: string; competitors: ResolvedCompetitor[] }) {
  const id = matchCompetitorId(name, competitors);
  const comp = id ? competitors.find((c) => c.id === id) : undefined;
  const isTarget = TARGET_NAME_RE.test(name);
  return (
    <li className={`ai-vendor ${isTarget ? "is-target" : ""}`}>
      {comp?.logoSrc ? (
        <img src={comp.logoSrc} alt="" />
      ) : (
        <span className="ai-vendor-dot" aria-hidden="true" />
      )}
      <span className="ai-vendor-name">{name}</span>
      {comp ? <span className="ai-vendor-price mono">{formatPerUnit(comp.currentPricePerImg)}</span> : null}
    </li>
  );
}

function CheckoutSteps({ stage, done }: { stage: CheckoutStage | null | undefined; done: boolean }) {
  const reached = done ? STAGES.length : stage ? STAGES.findIndex((s) => s.id === stage) : -1;
  return (
    <ol className="ai-steps mono">
      {STAGES.map((s, i) => (
        <li key={s.id} className={i < reached ? "is-done" : i === reached ? "is-current" : ""}>
          <span className="ai-step-box" aria-hidden="true" />
          {s.label}
        </li>
      ))}
    </ol>
  );
}

export function AgentInsightPanel({
  agent,
  competitors,
  variants,
  onClose,
}: {
  agent: AgentLiveState;
  competitors: ResolvedCompetitor[];
  variants: Variant[];
  onClose: () => void;
}) {
  const phase = pipelinePhase(agent);
  const lean = isPaymentProvider(agent.inclination.vendor) ? null : agent.inclination.vendor;
  const variant = variants.find((v) => v.id === agent.variant_id);
  const reasons = agent.reasons ?? [];
  const thought = agent.thought ?? null;
  const vendors = comparedVendors(agent);

  return (
    <aside className={`agent-insight phase-${phase}`} aria-label="Agent details">
      <header className="ai-head mono">
        <span className="ai-phase">{PHASE_LABEL[phase]}</span>
        <span className="ai-meta">
          {shortModel(agent.model)} · step {agent.step}/{agent.max_steps}
        </span>
        <button type="button" className="ai-close" onClick={onClose} aria-label="Close agent details">
          ×
        </button>
      </header>

      <div className="ai-body">
        <div className="ai-sub mono">
          <span className="ai-persona">{agent.persona_id.replace(/_/g, " ")}</span>
          {variant?.units_included
            ? ` · sees ${CURRENCY_SYMBOL}${(variant.price_cents / 100).toFixed(2)} for ${variant.units_included} ${UNIT.short}`
            : ""}
        </div>

        {phase === "searching" ? <p className="ai-lead">Searching</p> : null}

        {phase === "comparing" ? (
          <>
            <p className="ai-lead">Comparing {vendors.length > 0 ? `${vendors.length} vendors` : ""}</p>
            {vendors.length > 0 ? (
              <ul className="ai-vendors">
                {vendors.map((v) => (
                  <VendorRow key={v} name={v} competitors={competitors} />
                ))}
              </ul>
            ) : null}
          </>
        ) : null}

        {phase === "considering" || phase === "rival" ? (
          <>
            <p className="ai-lead">
              {phase === "rival" ? "Chose" : "Considering"} {agent.chosen_vendor ?? lean ?? "the options"}
            </p>
            {phase === "considering" ? (
              <div className="ai-conviction mono">
                <span>CONVICTION</span>
                <span className="ai-bar">
                  <span style={{ width: `${Math.round(agent.inclination.conviction * 100)}%` }} />
                </span>
                <strong>{Math.round(agent.inclination.conviction * 100)}%</strong>
              </div>
            ) : null}
            {reasons.length > 0 ? (
              <ul className="ai-reasons mono">
                {reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}

        {phase === "buying" || phase === "confirmed" || phase === "rebuying" ? (
          <>
            <p className="ai-lead">
              {phase === "confirmed" ? "Bought" : "Checkout on"} {agent.chosen_vendor ?? lean ?? "a vendor"}
            </p>
            <CheckoutSteps stage={agent.checkout_stage} done={phase === "confirmed"} />
            <div className="ai-path mono">
              {agent.checkout_path === "agent_api"
                ? "Agent-ready checkout API"
                : agent.checkout_path === "browser"
                  ? "Hosted checkout in the browser"
                  : "Opening the checkout"}
            </div>
          </>
        ) : null}

        {phase === "error" ? <p className="ai-lead">Stopped</p> : null}

        {thought && phase !== "searching" ? <blockquote className="ai-thought">{thought}</blockquote> : null}
        {agent.last_action ? <div className="ai-action mono">{agent.last_action}</div> : null}
        <a className="ai-powered mono" href="https://keenable.ai" target="_blank" rel="noreferrer">
          <span>SEARCH POWERED BY</span>
          <img src="/logos/keenable-mark.png" alt="" width={14} height={14} />
          <strong>Keenable</strong>
        </a>
      </div>
    </aside>
  );
}
