import type { Variant } from "@arctic/contracts";
import type { ApiKeyRow } from "./db.ts";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatMoney(priceCents: number, currency: string): string {
  const symbol = currency === "EUR" ? "€" : currency === "USD" ? "$" : `${currency} `;
  const major = Math.floor(priceCents / 100);
  const minor = String(priceCents % 100).padStart(2, "0");
  return `${symbol}${major}.${minor}`;
}

function currencySymbol(currency: string): string {
  return currency === "EUR" ? "€" : currency === "USD" ? "$" : `${currency} `;
}

function computeCentsPerImage(variant: Variant): number | null {
  if (!variant.units_included || variant.units_included <= 0) {
    return null;
  }
  return variant.price_cents / variant.units_included;
}

function formatUnitRate(variant: Variant): string {
  const cents = computeCentsPerImage(variant);
  if (cents === null) {
    return `${formatMoney(variant.price_cents, variant.currency)} / ${variant.unit}`;
  }
  return `${currencySymbol(variant.currency)}${(cents / 100).toFixed(3)} / image`;
}

function formatEstimateCost(variant: Variant, imageCount: number): string {
  const cents = computeCentsPerImage(variant);
  if (cents === null) {
    return formatMoney(variant.price_cents, variant.currency);
  }
  const totalCents = Math.max(1, Math.round(cents * imageCount));
  return formatMoney(totalCents, variant.currency);
}

type PricingTierSlot = "per_image" | "subscription" | "usage";

function getActiveTierSlot(model: Variant["pricing_model"]): PricingTierSlot {
  switch (model) {
    case "one_time":
    case "credits":
      return "per_image";
    case "subscription":
      return "subscription";
    case "usage":
      return "usage";
  }
}

function describePlan(variant: Variant): {
  planName: string;
  tagline: string;
  cadence: string;
  unitBadge: string;
  headlineDetail: string;
  bullets: string[];
} {
  const unitRate = formatUnitRate(variant);
  const includedText =
    variant.units_included !== null
      ? `${variant.units_included.toLocaleString("en-US")} high-resolution images`
      : `Metered generation per ${variant.unit}`;

  switch (variant.pricing_model) {
    case "credits":
      return {
        planName: "API Credit Pack",
        tagline: "Prepaid image balance that does not expire. Pay once, generate on demand.",
        cadence: `one-time · ${variant.unit}`,
        unitBadge: unitRate,
        headlineDetail: `${includedText} available immediately after checkout`,
        bullets: [
          `${includedText} (${unitRate})`,
          "Credits never expire across projects or autonomous runs",
          "No monthly subscription, seat fees, or automatic renewal",
          "Bearer API key issued immediately after Creem payment",
          "Full commercial usage rights with zero watermarks",
        ],
      };
    case "subscription":
      return {
        planName: variant.billing_period === "year" ? "Pro Annual API" : "Pro Monthly API",
        tagline: "Predictable recurring allocation built for continuous agent workflows.",
        cadence: variant.billing_period === "year" ? "per year" : "per month",
        unitBadge: unitRate,
        headlineDetail: `${includedText} renewed every ${variant.billing_period ?? "month"}`,
        bullets: [
          `${includedText} every ${variant.billing_period ?? "month"} (${unitRate})`,
          "Priority inference queue with 1.2s median latency",
          "Cancel anytime from your Creem billing portal",
          "Bearer API key issued immediately after Creem payment",
          "Full commercial usage rights with zero watermarks",
        ],
      };
    case "one_time":
      return {
        planName: "Starter Launch Pack",
        tagline: "A single compact allocation for one campaign, storefront, or autonomous job.",
        cadence: `one-time · ${variant.unit}`,
        unitBadge: unitRate,
        headlineDetail: `${includedText} in a single purchase`,
        bullets: [
          `${includedText} (${unitRate})`,
          "Zero recurring charges or subscription lock-in",
          "Covers hero banners, studio packshots, and editorial assets",
          "Bearer API key issued immediately after Creem payment",
          "Full commercial usage rights with zero watermarks",
        ],
      };
    case "usage":
      return {
        planName: "Pay-As-You-Go Meter",
        tagline: "Metered API billing — pay strictly for the assets your pipeline renders.",
        cadence: `metered · ${variant.unit}`,
        unitBadge: unitRate,
        headlineDetail: `${includedText} tracked per generation call`,
        bullets: [
          `Straightforward metered rate (${unitRate})`,
          "Live remaining balance exposed at GET /v1/account",
          "No recurring commitment or unused monthly allowance",
          "Bearer API key issued immediately after Creem payment",
          "Full commercial usage rights with zero watermarks",
        ],
      };
  }
}

function renderPricingCardsGrid(variant: Variant, compact: boolean): string {
  const activeSlot = getActiveTierSlot(variant.pricing_model);
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const plan = describePlan(variant);

  const cards: Array<{
    slot: PricingTierSlot;
    title: string;
    eyebrow: string;
    summary: string;
    iconSvg: string;
    placeholderPrice: string;
    placeholderNote: string;
    defaultBullets: string[];
    activeCta: string;
  }> = [
    {
      slot: "per_image",
      title: "Pay per Image",
      eyebrow: "On-demand",
      summary:
        "Pay only for the images generated. Built for agents with occasional or unpredictable visual workloads.",
      iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.5-3.5a2 2 0 0 0-2.8 0L6 20"/></svg>`,
      placeholderPrice: "Per-image rate",
      placeholderNote: "Configured per workspace · no fixed monthly fee",
      defaultBullets: [
        "No recurring commitment or unused balance",
        "Deterministic cost per rendered asset",
        "Instant Bearer key via Creem checkout",
      ],
      activeCta: "Select Pay per Image",
    },
    {
      slot: "subscription",
      title: "Monthly Subscription",
      eyebrow: "Recurring",
      summary:
        "A recurring monthly plan. Designed for agents and pipelines that generate production images regularly.",
      iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`,
      placeholderPrice: "Monthly rate",
      placeholderNote: "Predictable recurring spend · cancel anytime",
      defaultBullets: [
        "Predictable monthly spend for agent budgets",
        "Priority inference queue with 1.2s latency",
        "Automated invoicing via Creem MoR",
      ],
      activeCta: "Select Monthly Plan",
    },
    {
      slot: "usage",
      title: "Usage-Based Pricing",
      eyebrow: "Metered",
      summary:
        "Pay according to actual resource consumption. Scales cleanly for variable or high-volume autonomous runs.",
      iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>`,
      placeholderPrice: "Metered rate",
      placeholderNote: "Scales with API consumption · tracked per call",
      defaultBullets: [
        "Costs scale directly with actual API usage",
        "Live quota inspection via GET /v1/account",
        "Built for bursty or high-throughput swarms",
      ],
      activeCta: "Select Usage-Based",
    },
  ];

  const html = cards
    .map((card) => {
      const isActive = card.slot === activeSlot;
      const bullets = isActive ? plan.bullets.slice(0, compact ? 3 : 4) : card.defaultBullets;
      const badgeHtml = isActive
        ? `<span class="tier-badge tier-badge-live"><span class="live-dot"></span>Available Now</span>`
        : `<span class="tier-badge">${escapeHtml(card.eyebrow)}</span>`;

      const priceHtml = isActive
        ? `
          <div class="tier-price-row">
            <span class="tier-price num">${escapeHtml(priceText)}</span>
            <span class="tier-cadence mono">${escapeHtml(plan.cadence)}</span>
          </div>
          <div class="tier-rate-line">
            <span class="rate-pill mono num">${escapeHtml(plan.unitBadge)}</span>
            <span class="tier-plan-sub">${escapeHtml(plan.planName)}</span>
          </div>
        `
        : `
          <div class="tier-price-row">
            <span class="tier-price tier-price-placeholder">${escapeHtml(card.placeholderPrice)}</span>
          </div>
          <div class="tier-rate-line">
            <span class="tier-placeholder-note mono">${escapeHtml(card.placeholderNote)}</span>
          </div>
        `;

      const actionHtml = isActive
        ? `
          <form method="POST" action="/checkout" class="tier-action-form">
            <button type="submit" class="btn btn-primary btn-block">${escapeHtml(card.activeCta)} <span aria-hidden="true">→</span></button>
          </form>
        `
        : `
          <div class="tier-action-form">
            <a href="/pricing" class="btn btn-secondary btn-block">Inspect Active Offering</a>
          </div>
        `;

      return `
        <article class="tier-card${isActive ? " is-active" : ""}">
          <div class="tier-top">
            <div class="tier-title-group">
              <span class="tier-icon">${card.iconSvg}</span>
              <h3>${escapeHtml(card.title)}</h3>
            </div>
            ${badgeHtml}
          </div>
          <p class="tier-summary">${escapeHtml(card.summary)}</p>
          <div class="tier-price-box">
            ${priceHtml}
          </div>
          <ul class="tier-bullets">
            ${bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}
          </ul>
          ${actionHtml}
        </article>
      `;
    })
    .join("");

  return `<div class="pricing-grid" id="pricing-models">${html}</div>`;
}

function layout(brandName: string, title: string, activeNav: string, ctaLabel: string, body: string): string {
  const safeBrand = escapeHtml(brandName);
  const safeTitle = escapeHtml(title);
  const navItem = (href: string, label: string, key: string) =>
    `<a href="${href}" class="nav-link${activeNav === key ? " is-active" : ""}">${label}</a>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} — ${safeBrand}</title>
  <meta name="description" content="${safeBrand} is an agent-native AI image-generation marketplace and REST API for autonomous workflows." />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg-canvas: #08090d;
      --bg-surface: #0f1118;
      --bg-elevated: #141722;
      --bg-subtle: #191d2b;
      --bg-code: #0b0d13;

      --border-hairline: rgba(255, 255, 255, 0.08);
      --border-hover: rgba(255, 255, 255, 0.16);
      --border-accent: rgba(129, 140, 248, 0.55);

      --text-primary: #f5f7fb;
      --text-secondary: #9ca5b8;
      --text-muted: #68738a;

      --accent-400: #818cf8;
      --accent-500: #6366f1;
      --accent-600: #4f46e5;
      --accent-soft: rgba(99, 102, 241, 0.14);

      --cyan-400: #38bdf8;
      --emerald-400: #34d399;
      --emerald-soft: rgba(52, 211, 153, 0.12);

      --font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;

      --radius-sm: 6px;
      --radius-md: 10px;
      --radius-lg: 14px;
      --radius-pill: 999px;

      --space-1: 4px;
      --space-2: 8px;
      --space-3: 12px;
      --space-4: 16px;
      --space-5: 20px;
      --space-6: 24px;
      --space-8: 32px;
      --space-10: 40px;
      --space-12: 48px;
      --space-16: 64px;
    }

    *, *::before, *::after { box-sizing: border-box; }

    html { scroll-behavior: smooth; }

    body {
      margin: 0;
      min-height: 100vh;
      background-color: var(--bg-canvas);
      background-image:
        radial-gradient(ellipse 75% 42% at 50% -12%, rgba(99, 102, 241, 0.16), transparent 68%),
        radial-gradient(rgba(255, 255, 255, 0.03) 1px, transparent 1px);
      background-size: 100% 100%, 24px 24px;
      color: var(--text-primary);
      font-family: var(--font-sans);
      font-size: 15px;
      line-height: 1.55;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }

    a { color: inherit; text-decoration: none; }

    .container {
      max-width: 1160px;
      margin: 0 auto;
      padding: 0 var(--space-6);
    }

    .mono { font-family: var(--font-mono); }
    .num { font-feature-settings: "tnum" 1; }
    .muted { color: var(--text-secondary); }

    /* Navigation */
    .site-header {
      position: sticky;
      top: 0;
      z-index: 40;
      background: rgba(8, 9, 13, 0.78);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border-bottom: 1px solid var(--border-hairline);
    }

    .nav-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: 58px;
      gap: var(--space-6);
    }

    .brand-link {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      font-weight: 600;
      font-size: 15px;
      letter-spacing: -0.02em;
    }

    .brand-mark {
      width: 26px;
      height: 26px;
      border-radius: 7px;
      background: linear-gradient(135deg, rgba(129, 140, 248, 0.25), rgba(56, 189, 248, 0.15));
      border: 1px solid rgba(129, 140, 248, 0.45);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #c7d2fe;
    }

    .brand-badge {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 500;
      color: var(--text-muted);
      padding: 2px 7px;
      border-radius: var(--radius-pill);
      border: 1px solid var(--border-hairline);
      background: rgba(255, 255, 255, 0.02);
    }

    .nav-links {
      display: flex;
      align-items: center;
      gap: 26px;
    }

    .nav-link {
      font-size: 13.5px;
      font-weight: 500;
      color: var(--text-secondary);
      transition: color 140ms ease;
    }

    .nav-link:hover,
    .nav-link.is-active {
      color: var(--text-primary);
    }

    .nav-right {
      display: flex;
      align-items: center;
      gap: 14px;
    }

    .status-chip {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--text-secondary);
      padding: 4px 10px;
      border-radius: var(--radius-pill);
      border: 1px solid var(--border-hairline);
      background: rgba(255, 255, 255, 0.02);
    }

    .live-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--emerald-400);
      box-shadow: 0 0 8px rgba(52, 211, 153, 0.7);
      display: inline-block;
      flex-shrink: 0;
    }

    /* Buttons */
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 9px 16px;
      border-radius: var(--radius-sm);
      font-family: var(--font-sans);
      font-size: 13.5px;
      font-weight: 500;
      cursor: pointer;
      border: 1px solid var(--border-hover);
      background: rgba(255, 255, 255, 0.03);
      color: var(--text-primary);
      transition: background 150ms ease, border-color 150ms ease, transform 150ms ease;
      white-space: nowrap;
    }

    .btn:hover {
      background: rgba(255, 255, 255, 0.07);
      border-color: rgba(255, 255, 255, 0.28);
    }

    .btn-primary {
      background: var(--text-primary);
      color: #08090d;
      border-color: var(--text-primary);
      font-weight: 600;
    }

    .btn-primary:hover {
      background: #e2e8f0;
      border-color: #e2e8f0;
      transform: translateY(-1px);
    }

    .btn-secondary {
      background: rgba(255, 255, 255, 0.035);
      color: var(--text-primary);
      border-color: var(--border-hairline);
    }

    .btn-secondary:hover {
      background: rgba(255, 255, 255, 0.07);
      border-color: var(--border-hover);
    }

    .btn-sm {
      padding: 6px 13px;
      font-size: 13px;
    }

    .btn-block {
      width: 100%;
      padding: 10px 16px;
    }

    .ghost-link {
      font-size: 13.5px;
      font-weight: 500;
      color: var(--text-secondary);
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: color 140ms ease;
    }

    .ghost-link:hover { color: var(--text-primary); }

    /* Main & Hero (tuned for immediate above-the-fold clarity) */
    main {
      padding: 28px 0 80px;
    }

    .hero-block {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      margin-bottom: 24px;
    }

    .hero-top-row {
      width: 100%;
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: var(--space-8);
      flex-wrap: wrap;
    }

    .hero-copy {
      max-width: 680px;
    }

    .eyebrow {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 500;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: #c7d2fe;
      background: rgba(99, 102, 241, 0.1);
      border: 1px solid rgba(129, 140, 248, 0.28);
      padding: 4px 11px;
      border-radius: var(--radius-pill);
      margin-bottom: 14px;
    }

    h1 {
      font-size: clamp(2.1rem, 4vw, 3.1rem);
      font-weight: 700;
      line-height: 1.07;
      letter-spacing: -0.035em;
      margin: 0 0 12px;
      color: var(--text-primary);
    }

    .h1-muted {
      background: linear-gradient(95deg, #c7d2fe 0%, #7dd3fc 100%);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
    }

    .lead {
      font-size: 15.5px;
      line-height: 1.55;
      color: var(--text-secondary);
      margin: 0;
      max-width: 60ch;
    }

    .hero-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      padding-bottom: 2px;
    }

    .kicker {
      font-family: var(--font-mono);
      font-size: 11.5px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--accent-400);
      margin: 0 0 8px;
    }

    h2 {
      font-size: clamp(1.5rem, 2.5vw, 2rem);
      font-weight: 600;
      line-height: 1.18;
      letter-spacing: -0.025em;
      margin: 0 0 10px;
    }

    h3 {
      font-size: 15.5px;
      font-weight: 600;
      line-height: 1.3;
      letter-spacing: -0.015em;
      margin: 0;
    }

    /* Above-the-fold 3-Model Pricing Grid */
    .pricing-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
      align-items: stretch;
    }

    .tier-card {
      position: relative;
      display: flex;
      flex-direction: column;
      background: var(--bg-surface);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-lg);
      padding: 20px;
      transition: border-color 160ms ease, background 160ms ease;
    }

    .tier-card:hover {
      border-color: var(--border-hover);
      background: var(--bg-elevated);
    }

    .tier-card.is-active {
      border-color: var(--border-accent);
      background: linear-gradient(180deg, rgba(99, 102, 241, 0.1) 0%, rgba(15, 17, 24, 0.98) 46%);
      box-shadow: inset 0 1px 0 rgba(165, 180, 252, 0.32), 0 18px 40px -24px rgba(99, 102, 241, 0.45);
    }

    .tier-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
    }

    .tier-title-group {
      display: inline-flex;
      align-items: center;
      gap: 9px;
    }

    .tier-icon {
      width: 30px;
      height: 30px;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid var(--border-hairline);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--text-secondary);
      flex-shrink: 0;
    }

    .tier-card.is-active .tier-icon {
      background: rgba(99, 102, 241, 0.16);
      border-color: rgba(129, 140, 248, 0.4);
      color: #c7d2fe;
    }

    .tier-badge {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 500;
      color: var(--text-muted);
      padding: 3px 8px;
      border-radius: var(--radius-pill);
      border: 1px solid var(--border-hairline);
      background: rgba(255, 255, 255, 0.02);
      white-space: nowrap;
    }

    .tier-badge-live {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: #a7f3d0;
      background: var(--emerald-soft);
      border-color: rgba(52, 211, 153, 0.35);
    }

    .tier-summary {
      font-size: 13.5px;
      line-height: 1.5;
      color: var(--text-secondary);
      margin: 0 0 16px;
      min-height: 40px;
    }

    .tier-price-box {
      padding: 14px 0;
      border-top: 1px solid var(--border-hairline);
      border-bottom: 1px solid var(--border-hairline);
      margin-bottom: 14px;
    }

    .tier-price-row {
      display: flex;
      align-items: baseline;
      gap: 8px;
      flex-wrap: wrap;
    }

    .tier-price {
      font-size: 1.9rem;
      font-weight: 700;
      line-height: 1.08;
      letter-spacing: -0.03em;
      color: var(--text-primary);
    }

    .tier-price-placeholder {
      font-size: 1.25rem;
      font-weight: 600;
      color: var(--text-secondary);
      letter-spacing: -0.02em;
    }

    .tier-cadence {
      font-size: 12px;
      color: var(--text-muted);
    }

    .tier-rate-line {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-top: 8px;
    }

    .rate-pill {
      font-size: 11.5px;
      font-weight: 500;
      color: var(--emerald-400);
      background: var(--emerald-soft);
      border: 1px solid rgba(52, 211, 153, 0.25);
      padding: 2px 8px;
      border-radius: var(--radius-sm);
    }

    .tier-plan-sub {
      font-size: 12px;
      color: var(--text-secondary);
      font-weight: 500;
    }

    .tier-placeholder-note {
      font-size: 11.5px;
      color: var(--text-muted);
    }

    .tier-bullets {
      list-style: none;
      margin: 0 0 18px;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .tier-bullets li {
      position: relative;
      padding-left: 18px;
      font-size: 13px;
      line-height: 1.45;
      color: var(--text-secondary);
    }

    .tier-bullets li::before {
      content: "✓";
      position: absolute;
      left: 0;
      top: 0;
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--text-muted);
    }

    .tier-card.is-active .tier-bullets li {
      color: #d6dce8;
    }

    .tier-card.is-active .tier-bullets li::before {
      color: var(--accent-400);
    }

    .tier-action-form {
      margin-top: auto;
    }

    /* Sections */
    .section {
      margin-top: 56px;
      padding-top: 44px;
      border-top: 1px solid var(--border-hairline);
    }

    .section-head {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: var(--space-6);
      margin-bottom: 24px;
      flex-wrap: wrap;
    }

    /* Autonomous Agent Workflow Pipeline */
    .flow-strip {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
    }

    .flow-step {
      position: relative;
      background: var(--bg-surface);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-md);
      padding: 18px;
    }

    .flow-step-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
    }

    .flow-num {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--accent-400);
      background: var(--accent-soft);
      padding: 2px 7px;
      border-radius: var(--radius-sm);
    }

    .flow-arrow {
      font-family: var(--font-mono);
      font-size: 13px;
      color: var(--text-muted);
    }

    .flow-step h3 {
      font-size: 14.5px;
      margin-bottom: 6px;
    }

    .flow-step p {
      margin: 0 0 12px;
      font-size: 13px;
      color: var(--text-secondary);
      line-height: 1.5;
    }

    .flow-endpoint {
      display: inline-block;
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: #cbd5e1;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid var(--border-hairline);
      padding: 3px 8px;
      border-radius: var(--radius-sm);
    }

    /* Visual Identity Showcase + API Console */
    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 28px;
      align-items: start;
    }

    .two-col-showcase {
      display: grid;
      grid-template-columns: 1.05fr 0.95fr;
      gap: 24px;
      align-items: stretch;
    }

    .specimen-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }

    .specimen-card {
      background: var(--bg-surface);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-md);
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }

    .specimen-card.is-wide {
      grid-column: span 2;
    }

    .specimen-frame {
      position: relative;
      width: 100%;
      overflow: hidden;
      background: #0c0e15;
    }

    .specimen-frame svg {
      display: block;
      width: 100%;
      height: auto;
    }

    .specimen-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 12px;
      border-top: 1px solid var(--border-hairline);
      font-size: 12px;
    }

    .specimen-prompt {
      color: var(--text-primary);
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .specimen-dims {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--text-muted);
      flex-shrink: 0;
    }

    /* Telemetry Strip */
    .metrics-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      margin-top: 12px;
    }

    .metric-tile {
      background: var(--bg-surface);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-md);
      padding: 14px 16px;
    }

    .metric-label {
      font-family: var(--font-mono);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-muted);
      margin-bottom: 4px;
    }

    .metric-value {
      font-size: 1.15rem;
      font-weight: 600;
      letter-spacing: -0.02em;
      color: var(--text-primary);
    }

    /* Code Panels */
    .code-panel {
      background: var(--bg-code);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-md);
      overflow: hidden;
    }

    .code-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 10px 14px;
      background: rgba(255, 255, 255, 0.02);
      border-bottom: 1px solid var(--border-hairline);
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--text-muted);
    }

    .code-dots {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--text-secondary);
    }

    pre {
      margin: 0;
      padding: 16px;
      overflow-x: auto;
      font-family: var(--font-mono);
      font-size: 12.5px;
      line-height: 1.65;
      color: #d6deeb;
    }

    code {
      font-family: var(--font-mono);
      font-size: 0.9em;
    }

    p code, li code, td code {
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.06);
      padding: 1px 6px;
      border-radius: 4px;
      color: #e2e8f0;
    }

    /* Panels & Tables */
    .surface-panel {
      background: var(--bg-surface);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-lg);
      padding: 24px;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13.5px;
    }

    th, td {
      text-align: left;
      padding: 11px 12px 11px 0;
      border-bottom: 1px solid var(--border-hairline);
      vertical-align: top;
    }

    tr:last-child td,
    tr:last-child th {
      border-bottom: none;
    }

    th {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-muted);
    }

    td.right, th.right {
      text-align: right;
      padding-right: 0;
    }

    /* Docs & FAQ rows */
    .method-tag {
      display: inline-block;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 4px;
      background: var(--accent-soft);
      color: #c7d2fe;
      border: 1px solid rgba(129, 140, 248, 0.35);
      margin-right: 8px;
      vertical-align: middle;
    }

    .method-get {
      background: var(--emerald-soft);
      color: #a7f3d0;
      border-color: rgba(52, 211, 153, 0.35);
    }

    .faq-list {
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .faq-item {
      background: var(--bg-surface);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-md);
      padding: 16px 18px;
    }

    .faq-item h3 {
      font-size: 14px;
      margin-bottom: 6px;
    }

    .faq-item p {
      margin: 0;
      font-size: 13.5px;
      color: var(--text-secondary);
    }

    /* Key Box */
    .key-box {
      background: var(--bg-code);
      border: 1px solid var(--border-accent);
      border-radius: var(--radius-md);
      padding: 16px;
      font-family: var(--font-mono);
      font-size: 14px;
      color: #e0e7ff;
      word-break: break-all;
      margin: 16px 0 20px;
    }

    .fine-print {
      font-size: 12px;
      color: var(--text-muted);
      margin: 12px 0 0;
      line-height: 1.5;
    }

    /* Footer */
    .site-footer {
      border-top: 1px solid var(--border-hairline);
      padding: 28px 0;
      font-size: 13px;
      color: var(--text-muted);
    }

    .footer-inner {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;
    }

    @media (max-width: 960px) {
      .pricing-grid { grid-template-columns: 1fr; }
      .flow-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .two-col, .two-col-showcase { grid-template-columns: 1fr; }
      .status-chip { display: none; }
    }

    @media (max-width: 600px) {
      .flow-strip { grid-template-columns: 1fr; }
      .specimen-grid { grid-template-columns: 1fr; }
      .specimen-card.is-wide { grid-column: span 1; }
      .nav-cta { display: none; }
    }
  </style>
</head>
<body>
  <header class="site-header">
    <div class="container nav-bar">
      <a href="/" class="brand-link">
        <span class="brand-mark" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="12" cy="12" r="4"/></svg>
        </span>
        <span>${safeBrand}</span>
        <span class="brand-badge">API v1</span>
      </a>
      <nav class="nav-links" aria-label="Primary">
        ${navItem("/", "Overview", "home")}
        ${navItem("/pricing", "Pricing", "pricing")}
        ${navItem("/docs", "Docs", "docs")}
        <a href="/llms.txt" class="nav-link mono">/llms.txt</a>
      </nav>
      <div class="nav-right">
        <span class="status-chip"><span class="live-dot"></span>lumen-flux-pro</span>
        <a href="/pricing" class="btn btn-primary btn-sm nav-cta">${escapeHtml(ctaLabel)}</a>
      </div>
    </div>
  </header>

  <main class="container">${body}</main>

  <footer class="site-footer">
    <div class="container footer-inner">
      <div><strong style="color:var(--text-primary);">${safeBrand}</strong> — Agent-native AI image generation · Commercial rights included · 99.95% uptime</div>
      <div class="nav-links">
        <a href="/pricing" class="nav-link">Pricing</a>
        <a href="/docs" class="nav-link">Docs</a>
        <a href="/llms.txt" class="nav-link mono">/llms.txt</a>
      </div>
    </div>
  </footer>
</body>
</html>`;
}

export function renderHomePage(brandName: string, publicUrl: string, variant: Variant): string {
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const unitRate = formatUnitRate(variant);
  const plan = describePlan(variant);
  const remainingAfterFirst = variant.units_included !== null ? Math.max(0, variant.units_included - 1) : 99;

  const body = `
    <section class="hero-block">
      <div class="hero-top-row">
        <div class="hero-copy">
          <div class="eyebrow">
            <span class="live-dot"></span>
            Agent-Native Image Generation Marketplace
          </div>
          <h1>AI Image Generation, <span class="h1-muted">Built for Agents.</span></h1>
          <p class="lead">
            An agent-native marketplace for AI image generation. Discover image models, compare pricing,
            and generate production images through autonomous workflows.
          </p>
        </div>
        <div class="hero-actions">
          <a href="#pricing-models" class="btn btn-primary">Explore Pricing</a>
          <a href="/docs" class="btn btn-secondary">Connect an Agent</a>
          <a href="/llms.txt" class="ghost-link mono">GET /llms.txt ↗</a>
        </div>
      </div>
    </section>

    <section aria-label="Pricing models">
      ${renderPricingCardsGrid(variant, true)}
    </section>

    <section class="section">
      <div class="section-head">
        <div>
          <p class="kicker">Autonomous Workflow</p>
          <h2>Discover. Compare. Purchase. Generate.</h2>
        </div>
        <p class="muted" style="margin:0; max-width:44ch; font-size:14px;">
          Built for autonomous agents operating without human hand-holding. Plain HTML, machine-readable specs, and instant Creem checkout.
        </p>
      </div>

      <div class="flow-strip">
        <div class="flow-step">
          <div class="flow-step-top">
            <span class="flow-num">01</span>
            <span class="flow-arrow" aria-hidden="true">→</span>
          </div>
          <h3>Discover service</h3>
          <p>Inspect model capabilities, resolution limits, and active rates from plain HTML or our structured index.</p>
          <span class="flow-endpoint">GET /llms.txt</span>
        </div>
        <div class="flow-step">
          <div class="flow-step-top">
            <span class="flow-num">02</span>
            <span class="flow-arrow" aria-hidden="true">→</span>
          </div>
          <h3>Evaluate pricing</h3>
          <p>Compare Pay per Image, Monthly Subscription, and Usage-Based models with transparent per-image economics.</p>
          <span class="flow-endpoint">GET /pricing</span>
        </div>
        <div class="flow-step">
          <div class="flow-step-top">
            <span class="flow-num">03</span>
            <span class="flow-arrow" aria-hidden="true">→</span>
          </div>
          <h3>Purchase autonomously</h3>
          <p>Create a Creem checkout session programmatically and unlock your Bearer API key on payment confirmation.</p>
          <span class="flow-endpoint">POST /api/checkout</span>
        </div>
        <div class="flow-step">
          <div class="flow-step-top">
            <span class="flow-num">04</span>
            <span class="flow-arrow" aria-hidden="true">✓</span>
          </div>
          <h3>Generate image</h3>
          <p>Send prompt, dimensions, and style over HTTPS to receive permanent asset URLs and remaining balance.</p>
          <span class="flow-endpoint">POST /v1/images/generate</span>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section-head">
        <div>
          <p class="kicker">Generative Output · lumen-flux-pro</p>
          <h2>High-resolution visuals from a single HTTP call.</h2>
        </div>
        <a href="/docs" class="ghost-link">View full API reference →</a>
      </div>

      <div class="two-col-showcase">
        <div class="specimen-grid">
          <figure class="specimen-card is-wide" style="margin:0;">
            <div class="specimen-frame">
              <svg viewBox="0 0 640 240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Generated Nordic alpine sunrise visual specimen">
                <defs>
                  <linearGradient id="sky1" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#0f172a"/>
                    <stop offset="52%" stop-color="#1e293b"/>
                    <stop offset="100%" stop-color="#312e81"/>
                  </linearGradient>
                  <radialGradient id="sun1" cx="72%" cy="38%" r="36%">
                    <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.72"/>
                    <stop offset="45%" stop-color="#818cf8" stop-opacity="0.28"/>
                    <stop offset="100%" stop-color="#0f172a" stop-opacity="0"/>
                  </radialGradient>
                  <linearGradient id="ridge1" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#334155"/>
                    <stop offset="100%" stop-color="#0b0f19"/>
                  </linearGradient>
                  <linearGradient id="ridge2" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#1e293b"/>
                    <stop offset="100%" stop-color="#07090f"/>
                  </linearGradient>
                </defs>
                <rect width="640" height="240" fill="url(#sky1)"/>
                <rect width="640" height="240" fill="url(#sun1)"/>
                <circle cx="462" cy="88" r="24" fill="#fde68a" opacity="0.88"/>
                <path d="M0 165 L95 112 L185 148 L295 82 L410 138 L525 94 L640 144 L640 240 L0 240 Z" fill="url(#ridge1)" opacity="0.92"/>
                <path d="M0 198 L130 142 L248 176 L366 124 L496 174 L640 132 L640 240 L0 240 Z" fill="url(#ridge2)"/>
                <path d="M295 82 L322 104 L299 102 L286 112 Z" fill="#e2e8f0" opacity="0.26"/>
                <path d="M525 94 L552 114 L530 111 L514 122 Z" fill="#fef3c7" opacity="0.28"/>
              </svg>
            </div>
            <figcaption class="specimen-meta">
              <span class="specimen-prompt">"Nordic alpine ridge at sunrise, editorial framing"</span>
              <span class="specimen-dims">1536×1024 · 1.2s</span>
            </figcaption>
          </figure>

          <figure class="specimen-card" style="margin:0;">
            <div class="specimen-frame">
              <svg viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Generated studio product packshot visual specimen">
                <defs>
                  <linearGradient id="studioBg" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#18181b"/>
                    <stop offset="100%" stop-color="#09090b"/>
                  </linearGradient>
                  <radialGradient id="rimLight" cx="52%" cy="32%" r="55%">
                    <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.24"/>
                    <stop offset="100%" stop-color="#09090b" stop-opacity="0"/>
                  </radialGradient>
                  <linearGradient id="vessel" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#e2e8f0"/>
                    <stop offset="55%" stop-color="#94a3b8"/>
                    <stop offset="100%" stop-color="#334155"/>
                  </linearGradient>
                </defs>
                <rect width="320" height="200" fill="url(#studioBg)"/>
                <rect width="320" height="200" fill="url(#rimLight)"/>
                <ellipse cx="160" cy="158" rx="76" ry="14" fill="#020617" opacity="0.8"/>
                <rect x="122" y="54" width="76" height="98" rx="14" fill="url(#vessel)"/>
                <rect x="142" y="38" width="36" height="18" rx="4" fill="#cbd5e1"/>
                <rect x="132" y="88" width="56" height="28" rx="3" fill="#0f172a" opacity="0.88"/>
                <line x1="142" y1="99" x2="178" y2="99" stroke="#e2e8f0" stroke-width="2"/>
                <line x1="148" y1="107" x2="172" y2="107" stroke="#64748b" stroke-width="1.5"/>
              </svg>
            </div>
            <figcaption class="specimen-meta">
              <span class="specimen-prompt">"Minimalist matte studio packshot"</span>
              <span class="specimen-dims">1024×1024</span>
            </figcaption>
          </figure>

          <figure class="specimen-card" style="margin:0;">
            <div class="specimen-frame">
              <svg viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Generated refractive glass architecture visual specimen">
                <defs>
                  <linearGradient id="optBg" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#0f172a"/>
                    <stop offset="100%" stop-color="#111827"/>
                  </linearGradient>
                  <linearGradient id="prismA" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#818cf8" stop-opacity="0.82"/>
                    <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.22"/>
                  </linearGradient>
                  <linearGradient id="prismB" x1="1" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#c084fc" stop-opacity="0.5"/>
                    <stop offset="100%" stop-color="#0ea5e9" stop-opacity="0.16"/>
                  </linearGradient>
                </defs>
                <rect width="320" height="200" fill="url(#optBg)"/>
                <polygon points="160,26 244,162 76,162" fill="url(#prismA)" stroke="#c7d2fe" stroke-opacity="0.45" stroke-width="1.2"/>
                <polygon points="160,26 244,162 160,132" fill="url(#prismB)"/>
                <line x1="34" y1="108" x2="128" y2="96" stroke="#f8fafc" stroke-width="1.8" opacity="0.72"/>
                <line x1="192" y1="96" x2="290" y2="74" stroke="#38bdf8" stroke-width="2" opacity="0.78"/>
                <line x1="196" y1="104" x2="290" y2="108" stroke="#818cf8" stroke-width="2" opacity="0.75"/>
                <line x1="198" y1="112" x2="290" y2="140" stroke="#c084fc" stroke-width="2" opacity="0.65"/>
              </svg>
            </div>
            <figcaption class="specimen-meta">
              <span class="specimen-prompt">"Refractive glass prism, optical render"</span>
              <span class="specimen-dims">1024×1024</span>
            </figcaption>
          </figure>
        </div>

        <div style="display:flex; flex-direction:column; justify-content:space-between;">
          <div class="code-panel">
            <div class="code-head">
              <span class="code-dots">POST /v1/images/generate</span>
              <span>HTTP/1.1 · JSON</span>
            </div>
            <pre><code>curl -X POST ${escapeHtml(publicUrl)}/v1/images/generate \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "Nordic alpine ridge at sunrise, clean editorial framing",
    "width": 1536,
    "height": 1024,
    "style": "editorial"
  }'

# 200 OK (1.2s)
{
  "id": "img_8f2a9c41d0e3b712",
  "url": "${escapeHtml(publicUrl)}/v1/assets/img_8f2a9c41d0e3b712",
  "mime_type": "image/svg+xml",
  "width": 1536,
  "height": 1024,
  "units_used": 1,
  "units_remaining": ${remainingAfterFirst}
}</code></pre>
          </div>

          <div class="metrics-grid">
            <div class="metric-tile">
              <div class="metric-label">Effective Rate</div>
              <div class="metric-value num">${escapeHtml(unitRate)}</div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">Median Latency</div>
              <div class="metric-value num">1.2s</div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">Max Resolution</div>
              <div class="metric-value num">2048×2048</div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">Billing &amp; Tax</div>
              <div class="metric-value">Creem MoR</div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="two-col">
        <div class="surface-panel">
          <p class="kicker">Unit Economics</p>
          <h2 style="font-size:1.35rem;">Predictable spend per workload</h2>
          <p class="muted" style="font-size:13.5px; margin:0 0 18px;">
            Calculated directly from the active ${escapeHtml(unitRate)} rate (${escapeHtml(priceText)} · ${escapeHtml(plan.cadence)}).
          </p>
          <table>
            <thead>
              <tr>
                <th>Workload</th>
                <th class="right">Images</th>
                <th class="right">Est. Cost</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Landing page hero &amp; feature cards</td>
                <td class="right mono num">6</td>
                <td class="right mono num"><strong>${escapeHtml(formatEstimateCost(variant, 6))}</strong></td>
              </tr>
              <tr>
                <td>Editorial blog &amp; social launch kit</td>
                <td class="right mono num">20</td>
                <td class="right mono num"><strong>${escapeHtml(formatEstimateCost(variant, 20))}</strong></td>
              </tr>
              <tr>
                <td>E-commerce product catalog drop</td>
                <td class="right mono num">40</td>
                <td class="right mono num"><strong>${escapeHtml(formatEstimateCost(variant, 40))}</strong></td>
              </tr>
              <tr>
                <td>Full multi-channel campaign</td>
                <td class="right mono num">100</td>
                <td class="right mono num"><strong>${escapeHtml(formatEstimateCost(variant, 100))}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="surface-panel">
          <p class="kicker">Infrastructure Spec</p>
          <h2 style="font-size:1.35rem;">Engineered for programmatic buyers</h2>
          <p class="muted" style="font-size:13.5px; margin:0 0 18px;">
            Zero SDK lock-in, zero enterprise waitlists, and instant webhook provisioning.
          </p>
          <table>
            <tbody>
              <tr><th>Model</th><td><code>lumen-flux-pro</code> (editorial, studio packshots, UI assets)</td></tr>
              <tr><th>Dimensions</th><td class="mono num">256×256 up to 2048×2048 px</td></tr>
              <tr><th>Auth</th><td>Single <code>Authorization: Bearer &lt;API_KEY&gt;</code> header</td></tr>
              <tr><th>Discovery</th><td>Machine-readable spec at <a href="/llms.txt" class="mono" style="color:#c7d2fe;">/llms.txt</a></td></tr>
              <tr><th>Licensing</th><td>Full commercial ownership · zero watermarks</td></tr>
              <tr><th>Checkout</th><td>Creem Merchant of Record · instant activation</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  `;

  return layout(
    brandName,
    "AI Image Generation, Built for Agents",
    "home",
    `Get API key · ${priceText}`,
    body,
  );
}

export function renderPricingPage(brandName: string, variant: Variant): string {
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const plan = describePlan(variant);
  const items = plan.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("");

  const body = `
    <section class="hero-block">
      <div class="hero-top-row">
        <div class="hero-copy">
          <div class="eyebrow">
            <span class="live-dot"></span>
            Transparent Agent Pricing
          </div>
          <h1>Compare models, <span class="h1-muted">checkout in one call.</span></h1>
          <p class="lead">
            Plainly structured pricing backed by Creem Merchant of Record. Complete checkout to activate your
            Bearer API key immediately.
          </p>
        </div>
      </div>
    </section>

    <section aria-label="Pricing models">
      ${renderPricingCardsGrid(variant, false)}
    </section>

    <section class="section">
      <div class="two-col">
        <div class="surface-panel" style="border-color:var(--border-accent);">
          <div class="tier-top" style="margin-bottom:14px;">
            <div>
              <p class="kicker" style="margin-bottom:4px;">Active Plan Breakdown</p>
              <h2 style="font-size:1.45rem; margin:0;">${escapeHtml(plan.planName)}</h2>
            </div>
            <span class="rate-pill mono num">${escapeHtml(plan.unitBadge)}</span>
          </div>
          <p class="muted" style="margin:0 0 18px; font-size:14px;">${escapeHtml(plan.tagline)}</p>

          <div class="tier-price-box">
            <div class="tier-price-row">
              <span class="tier-price num" style="font-size:2.35rem;">${escapeHtml(priceText)}</span>
              <span class="tier-cadence mono">${escapeHtml(plan.cadence)}</span>
            </div>
            <p style="margin:10px 0 0; font-size:13.5px; font-weight:500; color:#e2e8f0;">${escapeHtml(plan.headlineDetail)}</p>
          </div>

          <ul class="tier-bullets" style="margin-bottom:22px;">${items}</ul>

          <form method="POST" action="/checkout">
            <button type="submit" class="btn btn-primary btn-block">Continue to Creem Checkout →</button>
          </form>
          <p class="fine-print">
            Merchant of Record: <strong style="color:var(--text-secondary);">Creem</strong> (global tax &amp; receipts handled automatically).
            Programmatic checkout available at <code>POST /api/checkout</code>.
          </p>
        </div>

        <div style="display:flex; flex-direction:column; gap:20px;">
          <div class="surface-panel">
            <p class="kicker">Cost Ledger</p>
            <h3 style="margin-bottom:14px;">Estimated project spend</h3>
            <table>
              <thead>
                <tr>
                  <th>Project</th>
                  <th class="right">Images</th>
                  <th class="right">Cost</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Landing page hero &amp; cards</td>
                  <td class="right mono num">6</td>
                  <td class="right mono num"><strong>${escapeHtml(formatEstimateCost(variant, 6))}</strong></td>
                </tr>
                <tr>
                  <td>Blog &amp; social launch kit</td>
                  <td class="right mono num">20</td>
                  <td class="right mono num"><strong>${escapeHtml(formatEstimateCost(variant, 20))}</strong></td>
                </tr>
                <tr>
                  <td>E-commerce product catalog</td>
                  <td class="right mono num">50</td>
                  <td class="right mono num"><strong>${escapeHtml(formatEstimateCost(variant, 50))}</strong></td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="faq-list">
            <div class="faq-item">
              <h3>When do I get my API key?</h3>
              <p>Immediately. As soon as Creem confirms payment, your key appears on <code>/success</code> and is active right away.</p>
            </div>
            <div class="faq-item">
              <h3>Do I own commercial rights to generated images?</h3>
              <p>Yes. Every asset rendered through ${escapeHtml(brandName)} includes full commercial usage rights and zero watermarks.</p>
            </div>
            <div class="faq-item">
              <h3>How do autonomous agents check remaining balance?</h3>
              <p>Call <code>GET /v1/account</code> with your Bearer key at any time to inspect remaining units and account status.</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  `;

  return layout(brandName, "Pricing", "pricing", `Buy now · ${priceText}`, body);
}

export function renderDocsPage(brandName: string, publicUrl: string): string {
  const safeUrl = escapeHtml(publicUrl);
  const body = `
    <section class="hero-block">
      <div class="hero-copy">
        <div class="eyebrow">API Reference · v1</div>
        <h1>${escapeHtml(brandName)} <span class="h1-muted">Documentation</span></h1>
        <p class="lead">
          Authenticate with the Bearer token provisioned after checkout and generate images over plain HTTPS.
          Agents can also parse the condensed specification at <a href="/llms.txt" class="mono" style="color:#c7d2fe;">/llms.txt</a>.
        </p>
      </div>
    </section>

    <section class="section" style="margin-top:28px; padding-top:32px;">
      <div class="two-col">
        <div>
          <h3><span class="method-tag">POST</span><code>/api/checkout</code></h3>
          <p class="muted" style="margin-top:10px;">
            Creates a Creem checkout session and returns <code>{ checkout_id, checkout_url, order_id }</code>.
            After payment confirmation, your Bearer key is provisioned automatically.
          </p>
        </div>
        <div class="code-panel">
          <div class="code-head"><span>cURL</span><span>JSON</span></div>
          <pre><code>curl -X POST ${safeUrl}/api/checkout \\
  -H "Content-Type: application/json"</code></pre>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="two-col">
        <div>
          <h3><span class="method-tag method-get">GET</span><code>/v1/account</code></h3>
          <p class="muted" style="margin-top:10px;">
            Returns account status, allocated units, consumed units, and remaining image balance.
          </p>
        </div>
        <div class="code-panel">
          <div class="code-head"><span>cURL</span><span>Bearer auth</span></div>
          <pre><code>curl ${safeUrl}/v1/account \\
  -H "Authorization: Bearer YOUR_API_KEY"</code></pre>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="two-col">
        <div>
          <h3><span class="method-tag">POST</span><code>/v1/images/generate</code></h3>
          <p class="muted" style="margin-top:10px;">
            Generates a visual asset from a prompt and returns a permanent hosted asset URL plus inline base64 data URI.
          </p>
          <div class="surface-panel" style="margin-top:18px; padding:16px 18px;">
            <table>
              <thead>
                <tr><th>Field</th><th>Type</th><th>Default</th></tr>
              </thead>
              <tbody>
                <tr><td><code>prompt</code></td><td>string (1–1000 chars)</td><td>required</td></tr>
                <tr><td><code>width</code></td><td>int (256–2048)</td><td class="mono">1024</td></tr>
                <tr><td><code>height</code></td><td>int (256–2048)</td><td class="mono">1024</td></tr>
                <tr><td><code>style</code></td><td>string</td><td><code>editorial</code></td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <div class="code-panel">
          <div class="code-head"><span>cURL</span><span>200 OK</span></div>
          <pre><code>curl -X POST ${safeUrl}/v1/images/generate \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "Scandinavian coffee bag on warm oak counter, natural daylight",
    "width": 1280,
    "height": 720,
    "style": "photorealistic"
  }'</code></pre>
        </div>
      </div>
    </section>
  `;

  return layout(brandName, "API Documentation", "docs", "View pricing", body);
}

export function renderSuccessPage(params: {
  brandName: string;
  publicUrl: string;
  apiKey: ApiKeyRow | null;
  statusMessage: string;
}): string {
  const safeUrl = escapeHtml(params.publicUrl);
  const remaining =
    params.apiKey && params.apiKey.units_total !== null
      ? `${params.apiKey.units_total - params.apiKey.units_used} of ${params.apiKey.units_total} images remaining`
      : "Pay-as-you-go active";

  const body = params.apiKey
    ? `
      <section>
        <div class="eyebrow" style="color:#a7f3d0; background:var(--emerald-soft); border-color:rgba(52,211,153,0.35);">
          <span class="live-dot"></span>
          Order Confirmed · API Key Active
        </div>
        <h1>Your ${escapeHtml(params.brandName)} key is ready.</h1>
        <p class="lead" style="margin-bottom:24px;">${escapeHtml(params.statusMessage)}</p>

        <div class="surface-panel" style="max-width:780px; border-color:var(--border-accent);">
          <div class="tier-top">
            <strong style="font-size:15px;">Bearer API Key</strong>
            <span class="rate-pill mono num">${escapeHtml(remaining)}</span>
          </div>
          <div class="key-box" id="api-key">${escapeHtml(params.apiKey.api_key)}</div>
          <div class="code-panel">
            <div class="code-head"><span>Quickstart</span><span>Ready to run</span></div>
            <pre><code>curl -X POST ${safeUrl}/v1/images/generate \\
  -H "Authorization: Bearer ${escapeHtml(params.apiKey.api_key)}" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt":"Clean alpine landscape hero banner","width":1536,"height":1024}'</code></pre>
          </div>
        </div>
      </section>
    `
    : `
      <section>
        <div class="eyebrow">Payment Confirmation Pending</div>
        <h1>Confirming your Creem order.</h1>
        <p class="lead" style="margin-bottom:24px;">${escapeHtml(params.statusMessage)}</p>
        <div class="hero-actions">
          <a href="" class="btn btn-primary">Refresh order status</a>
          <a href="/docs" class="btn btn-secondary">Read API docs →</a>
        </div>
      </section>
    `;

  return layout(params.brandName, "Order Confirmation", "pricing", "API docs", body);
}

export function renderLlmsTxt(brandName: string, publicUrl: string, variant: Variant): string {
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const unitRate = formatUnitRate(variant);
  const plan = describePlan(variant);
  return [
    `# ${brandName}`,
    "",
    "> Agent-native AI image generation marketplace and REST API for autonomous workflows.",
    "",
    "## Current Plan & Pricing",
    `- Plan: ${plan.planName}`,
    `- Price: ${priceText} (${plan.cadence})`,
    `- Effective Rate: ${unitRate}`,
    `- Included: ${plan.headlineDetail}`,
    `- Example Cost (6 landing-page hero images): ${formatEstimateCost(variant, 6)}`,
    `- Example Cost (40 e-commerce packshots): ${formatEstimateCost(variant, 40)}`,
    `- Pricing Page: ${publicUrl}/pricing`,
    `- Direct Checkout API: POST ${publicUrl}/api/checkout`,
    "",
    "## Capabilities",
    "- Model: lumen-flux-pro (editorial hero banners, studio packshots, UI assets)",
    "- Resolution: 256x256 up to 2048x2048",
    "- Median latency: 1.2 seconds per image",
    "- Commercial usage rights included, zero watermarks",
    "- Secure checkout & invoicing processed by Creem (Merchant of Record)",
    "- Instant Bearer API key provisioning upon payment confirmation",
    "",
    "## API Endpoints",
    `- GET ${publicUrl}/pricing : Full plan details and Creem checkout button`,
    `- POST ${publicUrl}/api/checkout : Returns JSON { checkout_id, checkout_url, order_id }`,
    `- GET ${publicUrl}/v1/account : Check remaining image quota (Authorization: Bearer <API_KEY>)`,
    `- POST ${publicUrl}/v1/images/generate : Generate an image from prompt/width/height/style (Authorization: Bearer <API_KEY>)`,
    `- GET ${publicUrl}/docs : Complete REST API reference`,
    "",
  ].join("\n");
}
