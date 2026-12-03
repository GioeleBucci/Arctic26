import { type BuyerPersona, type CompanyOption, formatBudget, MIXED_PERSONA_ID } from "../data/setup.ts";

interface BuyerSetupProps {
  companies: CompanyOption[];
  companyId: string;
  onSelectCompany: (id: string) => void;
  personas: BuyerPersona[];
  personaId: string;
  onSelectPersona: (id: string) => void;
  personasFromSwarm: boolean;
}

/** Step 01 picks the seller, step 02 picks who the buyer agents work for. */
export function BuyerSetup(props: BuyerSetupProps) {
  const { companies, companyId, onSelectCompany, personas, personaId, onSelectPersona, personasFromSwarm } =
    props;
  const company = companies.find((c) => c.id === companyId) ?? companies[0];
  const isLive = company?.live ?? false;
  const mixedBudget =
    personas.length > 0
      ? `${formatBudget(Math.min(...personas.map((p) => p.budget_cents)), personas[0]?.currency ?? "EUR")}–${formatBudget(
          Math.max(...personas.map((p) => p.budget_cents)),
          personas[0]?.currency ?? "EUR",
        )}`
      : "";

  return (
    <section className="setup-panel" aria-label="Run setup">
      <div className="setup-step">
        <div className="setup-step-head mono">
          <span className="setup-num">01</span>
          <span>WHO IS SELLING</span>
        </div>
        <div className="company-toggle mono" role="tablist" aria-label="Company">
          {companies.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={c.id === companyId}
              className={c.id === companyId ? "company-btn active" : "company-btn"}
              onClick={() => onSelectCompany(c.id)}
            >
              <span className="company-name">
                <span className={c.live ? "dot-live" : "dot-amber"} />
                {c.name}
              </span>
              <span className="company-niche">{c.niche}</span>
            </button>
          ))}
        </div>
        <div className="setup-note mono">{company?.note}</div>
      </div>

      <div className="setup-step">
        <div className="setup-step-head mono">
          <span className="setup-num">02</span>
          <span>WHO THE AGENTS BUY FOR</span>
          <span className="setup-src">
            {personasFromSwarm ? "personas from swarm" : "local persona copy"}
          </span>
        </div>

        {isLive ? (
          <div className="persona-grid">
            <button
              type="button"
              className={personaId === MIXED_PERSONA_ID ? "persona-card active" : "persona-card"}
              onClick={() => onSelectPersona(MIXED_PERSONA_ID)}
            >
              <span className="persona-top mono">
                <span>DEFAULT · {personas.length} PERSONAS</span>
                <span>{mixedBudget}</span>
              </span>
              <span className="persona-name">{company?.name ?? "LumenFrame"} preset</span>
              <span className="persona-policy">
                All {personas.length} {company?.name ?? "LumenFrame"} buyer personas, active by default.
              </span>
            </button>
            {personas.map((p) => {
              const isSelected = personaId === p.persona_id;
              const isInDefault = personaId === MIXED_PERSONA_ID;
              return (
                <button
                  key={p.persona_id}
                  type="button"
                  className={
                    isSelected
                      ? "persona-card active"
                      : isInDefault
                        ? "persona-card in-preset"
                        : "persona-card"
                  }
                  onClick={() => onSelectPersona(p.persona_id)}
                  title={p.persona_label}
                >
                  <span className="persona-top mono">
                    <span>{isInDefault ? "INCLUDED" : "CAP"}</span>
                    <span>{formatBudget(p.budget_cents, p.currency)}</span>
                  </span>
                  <span className="persona-name">{p.short}</span>
                  <span className="persona-policy">{p.policy || p.persona_label}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="persona-empty mono">
            No buyer personas for {company?.name} yet. Keenable would scan this niche and propose them.
          </div>
        )}
      </div>
    </section>
  );
}
