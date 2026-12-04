import { useEffect, useId, useState } from "react";
import type { OfferPosition } from "../data/marketField.ts";

export type SetPriceState = "idle" | "busy" | "done" | "error";

interface RunCompletePopupProps {
  startOffer: OfferPosition;
  finalOffer: OfferPosition;
  /** Price of the winning pack in cents, when the run tested real variants. */
  finalPackCents: number | null;
  marketCutPct: number;
  runsFinished: number;
  verifiedOrders: number;
  defaultName: string;
  onRename: (name: string) => Promise<void>;
  siteUrl: string;
  isReplay: boolean;
  runHourly: boolean;
  onToggleHourly: (on: boolean) => void;
  setPriceState: SetPriceState;
  setPriceMessage: string | null;
  onSetPrice: () => void;
  onNewRun: () => void;
  onDismiss: () => void;
}

/** When each part of the loop diagram arrives, in ms after the popup opens. */
const STEP_MS = { site: 0, toSwarm: 350, swarm: 900, back: 1300, price: 1900 } as const;
const COUNT_MS = 1000;

function useCountedPrice(from: number, to: number, delayMs: number): number {
  const [value, setValue] = useState(from);
  useEffect(() => {
    let raf = 0;
    const start = performance.now() + delayMs;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / COUNT_MS));
      const eased = 1 - (1 - t) ** 3;
      setValue(from + (to - from) * eased);
      if (t < 1) raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [from, to, delayMs]);
  return value;
}

function offerLine(o: OfferPosition): string {
  return `${o.packImages} img · ${o.billingMode === "subscription" ? "monthly" : o.billingMode.replace("_", "-")}`;
}

export function RunCompletePopup({
  startOffer,
  finalOffer,
  finalPackCents,
  marketCutPct,
  runsFinished,
  verifiedOrders,
  defaultName,
  onRename,
  siteUrl,
  isReplay,
  runHourly,
  onToggleHourly,
  setPriceState,
  setPriceMessage,
  onSetPrice,
  onNewRun,
  onDismiss,
}: RunCompletePopupProps) {
  const gradientId = useId();
  const arrowId = useId();
  const counted = useCountedPrice(startOffer.pricePerImg, finalOffer.pricePerImg, STEP_MS.price);
  const [name, setName] = useState("");
  const [nameState, setNameState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [nameError, setNameError] = useState<string | null>(null);

  const saveName = async () => {
    setNameState("saving");
    setNameError(null);
    try {
      await onRename(name.trim());
      setNameState("saved");
    } catch (err) {
      setNameState("error");
      setNameError(err instanceof Error ? err.message : "Could not save the name.");
    }
  };

  const delta = finalOffer.pricePerImg - startOffer.pricePerImg;
  const deltaPct = startOffer.pricePerImg > 0 ? Math.round((delta / startOffer.pricePerImg) * 100) : 0;
  const pricingUrl = `${siteUrl.replace(/\/+$/, "")}/pricing`;

  return (
    <div className="rcp-backdrop" role="dialog" aria-modal="true" aria-label="Run complete">
      <div className="rcp">
        <header className="rcp-head mono">
          <span className="rcp-badge">● CLEARING PRICE FOUND</span>
          <button type="button" className="rcp-close" onClick={onDismiss} aria-label="Close">
            ×
          </button>
        </header>

        <label className="rcp-name mono">
          <span>RUN NAME</span>
          <input
            type="text"
            value={name}
            placeholder={defaultName}
            maxLength={80}
            onChange={(e) => {
              setName(e.target.value);
              setNameState("idle");
            }}
            onBlur={() => {
              if (nameState === "idle" && name.trim()) void saveName();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void saveName();
            }}
          />
          <em className={`rcp-name-state is-${nameState}`}>
            {nameState === "saving"
              ? "Saving…"
              : nameState === "saved"
                ? "Saved"
                : nameState === "error"
                  ? (nameError ?? "Not saved")
                  : "Enter to save"}
          </em>
        </label>

        <div className="rcp-loop">
          <svg viewBox="0 0 520 220" className="rcp-loop-svg" aria-hidden="true">
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ff3d68" />
                <stop offset="52%" stopColor="#ff7a18" />
                <stop offset="100%" stopColor="#7209b7" />
              </linearGradient>
              <marker
                id={arrowId}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto"
              >
                <path d="M0 0 L10 5 L0 10 Z" fill="currentColor" />
              </marker>
            </defs>

            {/* The start price goes into the swarm... */}
            <path
              className="rcp-path rcp-path-in"
              style={{ animationDelay: `${STEP_MS.toSwarm}ms` }}
              d="M 106 138 C 180 196, 340 196, 414 138"
              pathLength={1}
              markerEnd={`url(#${arrowId})`}
            />
            <path className="rcp-flow rcp-flow-in" d="M 106 138 C 180 196, 340 196, 414 138" />
            {/* ...and the optimized price comes back to the site. */}
            <path
              className="rcp-path rcp-path-back"
              style={{ animationDelay: `${STEP_MS.back}ms` }}
              d="M 414 82 C 340 24, 180 24, 106 82"
              pathLength={1}
              markerEnd={`url(#${arrowId})`}
            />
            <path className="rcp-flow rcp-flow-back" d="M 414 82 C 340 24, 180 24, 106 82" />
            <rect className="rcp-packet rcp-packet-in" x="-3" y="-3" width="6" height="6">
              <animateMotion
                dur="2.4s"
                begin="1.9s"
                repeatCount="indefinite"
                path="M 106 138 C 180 196, 340 196, 414 138"
              />
            </rect>
            <rect className="rcp-packet rcp-packet-back" x="-3" y="-3" width="6" height="6">
              <animateMotion
                dur="2.4s"
                begin="3.1s"
                repeatCount="indefinite"
                path="M 414 82 C 340 24, 180 24, 106 82"
              />
            </rect>

            <text
              className="rcp-path-label"
              x="260"
              y="214"
              textAnchor="middle"
              style={{ animationDelay: `${STEP_MS.toSwarm + 300}ms` }}
            >
              €{startOffer.pricePerImg.toFixed(3)}/img · into the swarm
            </text>
            <text
              className="rcp-path-label"
              x="260"
              y="16"
              textAnchor="middle"
              style={{ animationDelay: `${STEP_MS.back + 300}ms` }}
            >
              €{finalOffer.pricePerImg.toFixed(3)}/img · back to the site
            </text>

            <g className="rcp-node rcp-node-site" style={{ animationDelay: `${STEP_MS.site}ms` }}>
              <rect className="rcp-ring" x="40" y="74" width="72" height="72" />
              <rect x="50" y="84" width="52" height="52" rx="12" fill={`url(#${gradientId})`} />
              <text x="76" y="166" textAnchor="middle" className="rcp-node-label">
                LUMENFRAME
              </text>
            </g>
            <g className="rcp-node rcp-node-swarm" style={{ animationDelay: `${STEP_MS.swarm}ms` }}>
              <rect className="rcp-ring" x="408" y="74" width="72" height="72" />
              <rect x="418" y="84" width="52" height="52" fill="#ffffff" stroke="#0a1322" strokeWidth="1.5" />
              <image
                href="/calibre-icon.png"
                x="426"
                y="92"
                width="36"
                height="36"
                style={{ imageRendering: "pixelated" }}
              />
              <text x="444" y="166" textAnchor="middle" className="rcp-node-label">
                CALIBRE SWARM
              </text>
            </g>
          </svg>

          <div className="rcp-price" style={{ animationDelay: `${STEP_MS.price}ms` }}>
            <span className="rcp-price-k mono">OPTIMIZED PRICE</span>
            <strong className="rcp-price-v">€{counted.toFixed(3)}</strong>
            <span className="rcp-price-unit mono">per image</span>
          </div>
        </div>

        <div className="rcp-compare mono">
          <div className="rcp-was">
            <span className="rcp-k">PREVIOUS</span>
            <s>€{startOffer.pricePerImg.toFixed(3)}/img</s>
            <span>{offerLine(startOffer)}</span>
          </div>
          <div className={`rcp-delta ${delta < 0 ? "is-down" : "is-up"}`}>
            {delta < 0 ? "↓" : "↑"} {Math.abs(deltaPct)}%
          </div>
          <div className="rcp-now">
            <span className="rcp-k">NEW</span>
            <strong>€{finalOffer.pricePerImg.toFixed(3)}/img</strong>
            <span>
              {offerLine(finalOffer)}
              {finalPackCents !== null ? ` · €${(finalPackCents / 100).toFixed(2)}` : ""}
            </span>
          </div>
        </div>

        <div className="rcp-stats mono">
          {marketCutPct}% of agents chose LumenFrame · {runsFinished} runs · {verifiedOrders} Creem orders
        </div>

        <footer className="rcp-actions mono">
          {!isReplay ? (
            <>
              <button
                type="button"
                className="rcp-set"
                disabled={setPriceState === "busy" || setPriceState === "done"}
                onClick={onSetPrice}
              >
                {setPriceState === "busy"
                  ? "Setting…"
                  : setPriceState === "done"
                    ? "✓ Price set"
                    : "Set price"}
              </button>
              <label className="rcp-hourly">
                <input
                  type="checkbox"
                  checked={runHourly}
                  onChange={(e) => onToggleHourly(e.target.checked)}
                />
                <span className="rcp-switch" aria-hidden="true" />
                Run hourly
              </label>
            </>
          ) : null}
          <a className="rcp-site" href={pricingUrl} target="_blank" rel="noreferrer">
            See it on LumenFrame ↗
          </a>
          {!isReplay ? (
            <button type="button" className="rcp-new" onClick={onNewRun}>
              Start new run →
            </button>
          ) : null}
        </footer>
        {setPriceMessage ? (
          <div className={`rcp-msg mono ${setPriceState === "error" ? "is-error" : ""}`}>
            {setPriceMessage}
          </div>
        ) : null}
      </div>
    </div>
  );
}
