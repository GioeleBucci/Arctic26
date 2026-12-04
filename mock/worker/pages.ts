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
    subtitle: string;
    placeholderPrice: string;
    placeholderNote: string;
    defaultBullets: string[];
    activeCta: string;
  }> = [
    {
      slot: "per_image",
      title: "Pay per Image",
      subtitle: "Pay only for the images generated. Ideal for occasional or unpredictable agent workloads.",
      placeholderPrice: "Per-image rate",
      placeholderNote: "Configured per workspace · no fixed monthly fee",
      defaultBullets: [
        "No recurring commitment",
        "Pay strictly for rendered assets",
        "Instant Bearer key after Creem checkout",
      ],
      activeCta: "Select Pay per Image",
    },
    {
      slot: "subscription",
      title: "Monthly Subscription",
      subtitle: "A recurring monthly plan. Ideal for agents and workflows that generate images regularly.",
      placeholderPrice: "Monthly rate",
      placeholderNote: "Predictable recurring spend · cancel anytime",
      defaultBullets: [
        "Predictable monthly spend",
        "Priority queue with 1.2s median latency",
        "Automated invoicing through Creem",
      ],
      activeCta: "Select Monthly Plan",
    },
    {
      slot: "usage",
      title: "Usage-Based Pricing",
      subtitle: "Pay according to actual resource consumption. Ideal for variable or high-volume workloads.",
      placeholderPrice: "Metered rate",
      placeholderNote: "Scales with consumption · tracked per call",
      defaultBullets: [
        "Costs scale directly with API usage",
        "Live balance via GET /v1/account",
        "No unused monthly allocation",
      ],
      activeCta: "Select Usage-Based",
    },
  ];

  const html = cards
    .map((card) => {
      const isActive = card.slot === activeSlot;
      const bullets = isActive ? plan.bullets.slice(0, compact ? 3 : 4) : card.defaultBullets;

      const labelHtml = isActive
        ? `<span class="tier-state tier-state-active">Current plan</span>`
        : `<span class="tier-state">Model</span>`;

      const priceHtml = isActive
        ? `
          <div class="tier-price-row">
            <span class="tier-price num">${escapeHtml(priceText)}</span>
            <span class="tier-cadence">${escapeHtml(plan.cadence)}</span>
          </div>
          <p class="tier-meta mono num">${escapeHtml(plan.unitBadge)} · ${escapeHtml(plan.planName)}</p>
        `
        : `
          <div class="tier-price-row">
            <span class="tier-price tier-price-muted">${escapeHtml(card.placeholderPrice)}</span>
          </div>
          <p class="tier-meta">${escapeHtml(card.placeholderNote)}</p>
        `;

      const actionHtml = isActive
        ? `
          <form method="POST" action="/checkout" class="tier-action">
            <button type="submit" class="btn btn-primary btn-block">${escapeHtml(card.activeCta)}</button>
          </form>
        `
        : `
          <div class="tier-action">
            <a href="/pricing" class="btn btn-outline btn-block">View pricing details</a>
          </div>
        `;

      return `
        <article class="tier-card${isActive ? " is-active" : ""}">
          <div class="tier-head">
            <h3>${escapeHtml(card.title)}</h3>
            ${labelHtml}
          </div>
          <p class="tier-desc">${escapeHtml(card.subtitle)}</p>
          <div class="tier-pricing">
            ${priceHtml}
          </div>
          <ul class="tier-list">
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
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #ffffff;
      --bg-warm: #f7f6f2;
      --bg-code: #f5f5f4;
      --ink: #111111;
      --ink-secondary: #52525b;
      --ink-muted: #71717a;
      --border: #e4e4e7;
      --border-strong: #111111;
      --accent: #2563eb;

      --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;

      --radius: 12px;
      --radius-pill: 999px;
    }

    *, *::before, *::after { box-sizing: border-box; }
    html { scroll-behavior: smooth; }

    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: var(--font-sans);
      font-size: 15px;
      line-height: 1.55;
      -webkit-font-smoothing: antialiased;
    }

    a { color: inherit; text-decoration: none; }

    .container {
      max-width: 1120px;
      margin: 0 auto;
      padding: 0 24px;
    }

    .mono { font-family: var(--font-mono); }
    .num { font-feature-settings: "tnum" 1; }
    .muted { color: var(--ink-secondary); }

    /* Header — simple, light, zero chrome */
    .site-header {
      background: var(--bg);
      border-bottom: 1px solid var(--border);
    }

    .nav-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: 64px;
      gap: 24px;
    }

    .brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      font-weight: 700;
      font-size: 16px;
      letter-spacing: -0.025em;
    }

    .brand-square {
      width: 22px;
      height: 22px;
      border-radius: 5px;
      background: var(--ink);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #ffffff;
    }

    .nav-links {
      display: flex;
      align-items: center;
      gap: 28px;
    }

    .nav-link {
      font-size: 14px;
      font-weight: 500;
      color: var(--ink-secondary);
      transition: color 120ms ease;
    }

    .nav-link:hover,
    .nav-link.is-active {
      color: var(--ink);
    }

    /* Buttons — crisp solid pill & simple outline */
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 10px 20px;
      border-radius: var(--radius-pill);
      font-family: var(--font-sans);
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid var(--ink);
      background: transparent;
      color: var(--ink);
      transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
      white-space: nowrap;
    }

    .btn-primary {
      background: var(--ink);
      color: #ffffff;
      border-color: var(--ink);
    }

    .btn-primary:hover {
      background: #27272a;
      border-color: #27272a;
    }

    .btn-outline {
      background: #ffffff;
      color: var(--ink);
      border-color: var(--border);
    }

    .btn-outline:hover {
      border-color: var(--ink);
    }

    .btn-sm {
      padding: 8px 16px;
      font-size: 13.5px;
    }

    .btn-block {
      width: 100%;
    }

    .text-link {
      font-size: 14px;
      font-weight: 600;
      color: var(--ink);
      border-bottom: 1px solid var(--border);
      padding-bottom: 2px;
    }

    .text-link:hover {
      border-bottom-color: var(--ink);
    }

    /* Hero — clean warm band, big clear typography, above-the-fold pricing */
    .hero-band {
      background: var(--bg-warm);
      border-bottom: 1px solid var(--border);
      padding: 36px 0 40px;
    }

    .hero-top {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 32px;
      flex-wrap: wrap;
      margin-bottom: 28px;
    }

    .hero-copy {
      max-width: 640px;
    }

    .eyebrow {
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--accent);
      margin: 0 0 10px;
    }

    h1 {
      font-size: clamp(2.2rem, 4.4vw, 3.35rem);
      font-weight: 700;
      line-height: 1.08;
      letter-spacing: -0.035em;
      margin: 0 0 12px;
      color: var(--ink);
    }

    .lead {
      font-size: 16px;
      line-height: 1.55;
      color: var(--ink-secondary);
      margin: 0;
      max-width: 58ch;
    }

    .hero-actions {
      display: flex;
      align-items: center;
      gap: 14px;
      flex-wrap: wrap;
    }

    /* Three Pricing Models — clean, flat, calm, above the fold */
    .pricing-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
      align-items: stretch;
    }

    .tier-card {
      display: flex;
      flex-direction: column;
      background: #ffffff;
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 22px;
    }

    .tier-card.is-active {
      border: 1.5px solid var(--border-strong);
    }

    .tier-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 8px;
    }

    .tier-head h3 {
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.015em;
      margin: 0;
    }

    .tier-state {
      font-size: 12px;
      font-weight: 500;
      color: var(--ink-muted);
      white-space: nowrap;
    }

    .tier-state-active {
      color: var(--accent);
      font-weight: 600;
    }

    .tier-desc {
      font-size: 13.5px;
      line-height: 1.5;
      color: var(--ink-secondary);
      margin: 0 0 16px;
      min-height: 40px;
    }

    .tier-pricing {
      padding: 14px 0;
      border-top: 1px solid var(--border);
      border-bottom: 1px solid var(--border);
      margin-bottom: 14px;
    }

    .tier-price-row {
      display: flex;
      align-items: baseline;
      gap: 8px;
      flex-wrap: wrap;
    }

    .tier-price {
      font-size: 2rem;
      font-weight: 700;
      line-height: 1.05;
      letter-spacing: -0.03em;
    }

    .tier-price-muted {
      font-size: 1.25rem;
      font-weight: 600;
      color: var(--ink-secondary);
      letter-spacing: -0.02em;
    }

    .tier-cadence {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--ink-muted);
    }

    .tier-meta {
      margin: 6px 0 0;
      font-size: 12.5px;
      color: var(--ink-muted);
    }

    .tier-list {
      list-style: none;
      margin: 0 0 18px;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }

    .tier-list li {
      font-size: 13.5px;
      color: var(--ink-secondary);
      padding-left: 16px;
      position: relative;
    }

    .tier-list li::before {
      content: "–";
      position: absolute;
      left: 0;
      color: var(--ink-muted);
    }

    .tier-action {
      margin-top: auto;
    }

    /* Main Content — open whitespace, no unnecessary boxes */
    .page-body {
      padding: 64px 0 88px;
    }

    .section + .section {
      margin-top: 64px;
      padding-top: 56px;
      border-top: 1px solid var(--border);
    }

    h2 {
      font-size: clamp(1.6rem, 2.6vw, 2.1rem);
      font-weight: 700;
      line-height: 1.15;
      letter-spacing: -0.03em;
      margin: 0 0 10px;
    }

    h3 {
      font-size: 16px;
      font-weight: 600;
      line-height: 1.3;
      margin: 0 0 6px;
    }

    .section-intro {
      max-width: 56ch;
      margin: 0 0 32px;
      color: var(--ink-secondary);
      font-size: 15px;
    }

    /* Workflow — simple 4-column typographic strip, zero boxes */
    .workflow-row {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 28px;
    }

    .workflow-num {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--ink-muted);
      margin-bottom: 10px;
    }

    .workflow-item p {
      font-size: 14px;
      color: var(--ink-secondary);
      margin: 0 0 10px;
    }

    .workflow-route {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--ink);
    }

    /* Visual Gallery + Code — simple rounded frames & flat light code block */
    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 44px;
      align-items: start;
    }

    .gallery-row {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
      margin-bottom: 36px;
    }

    .gallery-item {
      margin: 0;
    }

    .gallery-frame {
      border-radius: var(--radius);
      overflow: hidden;
      background: var(--bg-warm);
      aspect-ratio: 4 / 3;
    }

    .gallery-frame svg {
      display: block;
      width: 100%;
      height: 100%;
    }

    .gallery-caption {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 8px;
      margin-top: 10px;
      font-size: 13px;
    }

    .gallery-caption span:first-child {
      font-weight: 500;
      color: var(--ink);
    }

    .gallery-caption span:last-child {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--ink-muted);
      white-space: nowrap;
    }

    /* Clean flat code block */
    .code-block {
      background: var(--bg-code);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      overflow: hidden;
    }

    .code-label {
      display: flex;
      justify-content: space-between;
      padding: 10px 16px;
      border-bottom: 1px solid var(--border);
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--ink-muted);
    }

    pre {
      margin: 0;
      padding: 18px 16px;
      overflow-x: auto;
      font-family: var(--font-mono);
      font-size: 12.5px;
      line-height: 1.65;
      color: var(--ink);
    }

    code {
      font-family: var(--font-mono);
      font-size: 0.9em;
    }

    p code, li code, td code {
      background: var(--bg-code);
      padding: 2px 6px;
      border-radius: 4px;
    }

    /* Simple open tables */
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
    }

    th, td {
      text-align: left;
      padding: 12px 12px 12px 0;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }

    th {
      font-size: 12px;
      font-weight: 600;
      color: var(--ink-muted);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    td.right, th.right {
      text-align: right;
      padding-right: 0;
    }

    /* Open FAQ / Detail rows */
    .plain-list {
      border-top: 1px solid var(--border);
    }

    .plain-row {
      padding: 18px 0;
      border-bottom: 1px solid var(--border);
    }

    .plain-row p {
      margin: 4px 0 0;
      font-size: 14px;
      color: var(--ink-secondary);
    }

    .method-label {
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 500;
      color: var(--accent);
      margin-right: 8px;
    }

    /* Active plan detail column on /pricing */
    .plan-detail-box {
      background: var(--bg-warm);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 28px;
    }

    .key-box {
      background: var(--bg-code);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius);
      padding: 16px;
      font-family: var(--font-mono);
      font-size: 14px;
      word-break: break-all;
      margin: 16px 0 20px;
    }

    .fine-print {
      font-size: 12.5px;
      color: var(--ink-muted);
      margin: 12px 0 0;
    }

    /* Footer */
    .site-footer {
      border-top: 1px solid var(--border);
      padding: 28px 0;
      font-size: 13.5px;
      color: var(--ink-muted);
    }

    .footer-inner {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;
    }

    @media (max-width: 920px) {
      .pricing-grid { grid-template-columns: 1fr; }
      .workflow-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .gallery-row { grid-template-columns: 1fr; }
      .two-col { grid-template-columns: 1fr; gap: 32px; }
    }

    @media (max-width: 600px) {
      .workflow-row { grid-template-columns: 1fr; }
      .nav-cta { display: none; }
    }
  </style>
</head>
<body>
  <header class="site-header">
    <div class="container nav-bar">
      <a href="/" class="brand">
        <span class="brand-square" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="12" height="12" rx="2"/><circle cx="8" cy="8" r="2.5"/></svg>
        </span>
        <span>${safeBrand}</span>
      </a>
      <nav class="nav-links" aria-label="Primary">
        ${navItem("/", "Overview", "home")}
        ${navItem("/pricing", "Pricing", "pricing")}
        ${navItem("/docs", "Docs", "docs")}
        <a href="/llms.txt" class="nav-link mono">llms.txt</a>
      </nav>
      <a href="/pricing" class="btn btn-primary btn-sm nav-cta">${escapeHtml(ctaLabel)}</a>
    </div>
  </header>

  <main>${body}</main>

  <footer class="site-footer">
    <div class="container footer-inner">
      <div><strong style="color:var(--ink);">${safeBrand}</strong> — Agent-native AI image generation · Commercial rights included · 99.95% uptime</div>
      <div class="nav-links">
        <a href="/pricing" class="nav-link">Pricing</a>
        <a href="/docs" class="nav-link">Docs</a>
        <a href="/llms.txt" class="nav-link mono">llms.txt</a>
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
    <div class="hero-band">
      <div class="container">
        <section class="hero-top">
          <div class="hero-copy">
            <p class="eyebrow">Agent-Native Image Generation</p>
            <h1>AI Image Generation, Built for Agents.</h1>
            <p class="lead">
              An agent-native marketplace for AI image generation. Discover image models, compare pricing,
              and generate images through autonomous workflows.
            </p>
          </div>
          <div class="hero-actions">
            <a href="#pricing-models" class="btn btn-primary">Explore pricing</a>
            <a href="/docs" class="text-link">Connect an agent →</a>
          </div>
        </section>

        <section aria-label="Pricing models">
          ${renderPricingCardsGrid(variant, true)}
        </section>
      </div>
    </div>

    <div class="page-body">
      <div class="container">
        <section class="section">
          <p class="eyebrow">Autonomous Workflow</p>
          <h2>Discover. Compare. Purchase. Generate.</h2>
          <p class="section-intro">
            Built for autonomous agents operating without human hand-holding. Plain HTML, machine-readable pricing, and instant Creem checkout.
          </p>

          <div class="workflow-row">
            <div class="workflow-item">
              <div class="workflow-num">01 / Discover</div>
              <h3>Discover service</h3>
              <p>Inspect model specs, output resolution, and active rates from HTML or our plain-text index.</p>
              <span class="workflow-route">GET /llms.txt</span>
            </div>
            <div class="workflow-item">
              <div class="workflow-num">02 / Evaluate</div>
              <h3>Evaluate pricing</h3>
              <p>Compare Pay per Image, Monthly Subscription, and Usage-Based models with transparent unit rates.</p>
              <span class="workflow-route">GET /pricing</span>
            </div>
            <div class="workflow-item">
              <div class="workflow-num">03 / Purchase</div>
              <h3>Purchase via Creem</h3>
              <p>Request a hosted checkout URL programmatically and receive an active Bearer API key on payment.</p>
              <span class="workflow-route">POST /api/checkout</span>
            </div>
            <div class="workflow-item">
              <div class="workflow-num">04 / Generate</div>
              <h3>Generate image</h3>
              <p>Post a prompt, dimensions, and style to receive a permanent asset URL and remaining quota.</p>
              <span class="workflow-route">POST /v1/images/generate</span>
            </div>
          </div>
        </section>

        <section class="section">
          <p class="eyebrow">Model · lumen-flux-pro</p>
          <h2>Production visuals over plain HTTP.</h2>
          <p class="section-intro">
            High-resolution hero banners, studio packshots, and editorial graphics up to 2048×2048 px with 1.2s median latency.
          </p>

          <div class="gallery-row">
            <figure class="gallery-item">
              <div class="gallery-frame">
                <svg viewBox="0 0 400 300" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Editorial sunrise landscape">
                  <defs>
                    <linearGradient id="g1" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stop-color="#f6d5c3"/>
                      <stop offset="55%" stop-color="#eab69f"/>
                      <stop offset="100%" stop-color="#d49a89"/>
                    </linearGradient>
                  </defs>
                  <rect width="400" height="300" fill="url(#g1)"/>
                  <circle cx="290" cy="96" r="36" fill="#fff7ed"/>
                  <path d="M0 215 L108 148 L215 196 L320 132 L400 176 L400 300 L0 300 Z" fill="#475569"/>
                  <path d="M0 245 L145 186 L275 232 L400 182 L400 300 L0 300 Z" fill="#1e293b"/>
                </svg>
              </div>
              <figcaption class="gallery-caption">
                <span>Editorial landscape</span>
                <span>1536×1024</span>
              </figcaption>
            </figure>

            <figure class="gallery-item">
              <div class="gallery-frame">
                <svg viewBox="0 0 400 300" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Minimalist ceramic studio packshot">
                  <rect width="400" height="300" fill="#e9e7e1"/>
                  <ellipse cx="200" cy="236" rx="88" ry="16" fill="#d4d1c7"/>
                  <rect x="148" y="88" width="104" height="142" rx="18" fill="#1f2937"/>
                  <rect x="176" y="64" width="48" height="24" rx="5" fill="#374151"/>
                  <rect x="164" y="138" width="72" height="34" rx="3" fill="#f7f6f2"/>
                </svg>
              </div>
              <figcaption class="gallery-caption">
                <span>Studio product packshot</span>
                <span>1024×1024</span>
              </figcaption>
            </figure>

            <figure class="gallery-item">
              <div class="gallery-frame">
                <svg viewBox="0 0 400 300" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Architectural composition">
                  <rect width="400" height="300" fill="#dbeafe"/>
                  <circle cx="145" cy="150" r="82" fill="#2563eb"/>
                  <rect x="180" y="72" width="136" height="168" rx="6" fill="#0f172a"/>
                  <circle cx="248" cy="156" r="34" fill="#f8fafc"/>
                </svg>
              </div>
              <figcaption class="gallery-caption">
                <span>Brand graphic asset</span>
                <span>1280×960</span>
              </figcaption>
            </figure>
          </div>

          <div class="two-col">
            <div>
              <h3>Single endpoint, predictable JSON</h3>
              <p class="muted" style="margin:0 0 20px;">
                Pass your Bearer key in the <code>Authorization</code> header. No SDK required, no session cookies, and full commercial rights on every rendered image.
              </p>
              <table>
                <tbody>
                  <tr><th>Model</th><td><code>lumen-flux-pro</code></td></tr>
                  <tr><th>Resolution</th><td class="mono num">256×256 to 2048×2048 px</td></tr>
                  <tr><th>Median latency</th><td class="mono num">1.2s</td></tr>
                  <tr><th>Agent index</th><td><a href="/llms.txt" class="text-link mono">/llms.txt</a></td></tr>
                  <tr><th>Billing</th><td>Creem Merchant of Record</td></tr>
                </tbody>
              </table>
            </div>

            <div class="code-block">
              <div class="code-label">
                <span>POST /v1/images/generate</span>
                <span>JSON</span>
              </div>
              <pre><code>curl -X POST ${escapeHtml(publicUrl)}/v1/images/generate \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "Nordic alpine ridge at sunrise, editorial framing",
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
          </div>
        </section>

        <section class="section">
          <div class="two-col">
            <div>
              <p class="eyebrow">Unit Economics</p>
              <h2>Know what a run costs up front.</h2>
              <p class="muted" style="margin:0 0 20px; max-width:46ch;">
                Calculated directly from the active ${escapeHtml(unitRate)} rate (${escapeHtml(priceText)} · ${escapeHtml(plan.cadence)}).
                No hidden token multipliers or per-seat fees.
              </p>
              <a href="/pricing" class="btn btn-outline">Review full pricing</a>
            </div>

            <table>
              <thead>
                <tr>
                  <th>Typical workload</th>
                  <th class="right">Images</th>
                  <th class="right">Estimated cost</th>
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
        </section>
      </div>
    </div>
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
    <div class="hero-band">
      <div class="container">
        <section class="hero-top">
          <div class="hero-copy">
            <p class="eyebrow">Pricing</p>
            <h1>Simple pricing for autonomous agents.</h1>
            <p class="lead">
              Compare the three pricing models and check out through Creem to receive your Bearer API key immediately.
            </p>
          </div>
        </section>

        <section aria-label="Pricing models">
          ${renderPricingCardsGrid(variant, false)}
        </section>
      </div>
    </div>

    <div class="page-body">
      <div class="container">
        <section class="section">
          <div class="two-col">
            <div class="plan-detail-box">
              <p class="eyebrow">Current Offering</p>
              <h2>${escapeHtml(plan.planName)}</h2>
              <p class="muted" style="margin:0 0 18px;">${escapeHtml(plan.tagline)}</p>

              <div class="tier-pricing">
                <div class="tier-price-row">
                  <span class="tier-price num">${escapeHtml(priceText)}</span>
                  <span class="tier-cadence">${escapeHtml(plan.cadence)}</span>
                </div>
                <p class="tier-meta mono num">${escapeHtml(plan.unitBadge)} · ${escapeHtml(plan.headlineDetail)}</p>
              </div>

              <ul class="tier-list" style="margin-bottom:22px;">${items}</ul>

              <form method="POST" action="/checkout">
                <button type="submit" class="btn btn-primary btn-block">Continue to Creem checkout →</button>
              </form>
              <p class="fine-print">
                Merchant of Record: <strong>Creem</strong> (tax and receipts handled automatically).
                Programmatic checkout available at <code>POST /api/checkout</code>.
              </p>
            </div>

            <div>
              <h3 style="margin-bottom:14px;">Estimated workload costs</h3>
              <table style="margin-bottom:36px;">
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

              <div class="plain-list">
                <div class="plain-row">
                  <h3>When do I get my API key?</h3>
                  <p>Immediately. As soon as Creem confirms payment, your key appears on <code>/success</code> and is ready to call.</p>
                </div>
                <div class="plain-row">
                  <h3>Do I own commercial rights to generated images?</h3>
                  <p>Yes. Every asset rendered through ${escapeHtml(brandName)} includes full commercial rights and zero watermarks.</p>
                </div>
                <div class="plain-row">
                  <h3>How do agents inspect remaining balance?</h3>
                  <p>Call <code>GET /v1/account</code> with your Bearer key at any time to check remaining units and status.</p>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;

  return layout(brandName, "Pricing", "pricing", `Buy now · ${priceText}`, body);
}

export function renderDocsPage(brandName: string, publicUrl: string): string {
  const safeUrl = escapeHtml(publicUrl);
  const body = `
    <div class="hero-band">
      <div class="container">
        <div class="hero-copy">
          <p class="eyebrow">API Reference · v1</p>
          <h1>${escapeHtml(brandName)} Documentation</h1>
          <p class="lead">
            Authenticate with the Bearer token provisioned after checkout and generate images over plain HTTPS.
            A plain-text spec for agents is served at <a href="/llms.txt" class="text-link mono">/llms.txt</a>.
          </p>
        </div>
      </div>
    </div>

    <div class="page-body">
      <div class="container">
        <section class="section">
          <div class="two-col">
            <div>
              <h3><span class="method-label">POST</span><code>/api/checkout</code></h3>
              <p class="muted">
                Creates a Creem checkout session and returns <code>{ checkout_id, checkout_url, order_id }</code>.
                After payment confirmation, your Bearer key is provisioned automatically.
              </p>
            </div>
            <div class="code-block">
              <div class="code-label"><span>cURL</span><span>JSON</span></div>
              <pre><code>curl -X POST ${safeUrl}/api/checkout \\
  -H "Content-Type: application/json"</code></pre>
            </div>
          </div>
        </section>

        <section class="section">
          <div class="two-col">
            <div>
              <h3><span class="method-label">GET</span><code>/v1/account</code></h3>
              <p class="muted">
                Returns account status, allocated units, consumed units, and remaining image balance.
              </p>
            </div>
            <div class="code-block">
              <div class="code-label"><span>cURL</span><span>Bearer auth</span></div>
              <pre><code>curl ${safeUrl}/v1/account \\
  -H "Authorization: Bearer YOUR_API_KEY"</code></pre>
            </div>
          </div>
        </section>

        <section class="section">
          <div class="two-col">
            <div>
              <h3><span class="method-label">POST</span><code>/v1/images/generate</code></h3>
              <p class="muted" style="margin-bottom:20px;">
                Generates a visual asset from a prompt and returns a permanent hosted asset URL plus inline base64 data URI.
              </p>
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
            <div class="code-block">
              <div class="code-label"><span>cURL</span><span>200 OK</span></div>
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
      </div>
    </div>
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
      <div class="page-body">
        <div class="container" style="max-width:780px;">
          <p class="eyebrow">Order Confirmed · API Key Active</p>
          <h1>Your ${escapeHtml(params.brandName)} key is ready.</h1>
          <p class="lead" style="margin-bottom:28px;">${escapeHtml(params.statusMessage)}</p>

          <div class="tier-head" style="margin-bottom:4px;">
            <strong>Bearer API Key</strong>
            <span class="tier-state tier-state-active mono num">${escapeHtml(remaining)}</span>
          </div>
          <div class="key-box" id="api-key">${escapeHtml(params.apiKey.api_key)}</div>

          <div class="code-block">
            <div class="code-label"><span>Quickstart</span><span>Ready to run</span></div>
            <pre><code>curl -X POST ${safeUrl}/v1/images/generate \\
  -H "Authorization: Bearer ${escapeHtml(params.apiKey.api_key)}" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt":"Clean alpine landscape hero banner","width":1536,"height":1024}'</code></pre>
          </div>
        </div>
      </div>
    `
    : `
      <div class="page-body">
        <div class="container" style="max-width:780px;">
          <p class="eyebrow">Payment Confirmation Pending</p>
          <h1>Confirming your Creem order.</h1>
          <p class="lead" style="margin-bottom:24px;">${escapeHtml(params.statusMessage)}</p>
          <div class="hero-actions">
            <a href="" class="btn btn-primary">Refresh order status</a>
            <a href="/docs" class="text-link">Read API docs →</a>
          </div>
        </div>
      </div>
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
