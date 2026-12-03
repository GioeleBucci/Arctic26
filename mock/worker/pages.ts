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
        tagline: "Prepaid image balance that does not expire. Pay once, use whenever you ship.",
        cadence: `one-time · ${variant.unit}`,
        unitBadge: unitRate,
        headlineDetail: `${includedText} available immediately after checkout`,
        bullets: [
          `${includedText} (${unitRate})`,
          "Credits never expire across projects or environments",
          "No monthly subscription, seat fees, or automatic renewal",
          "Bearer API key issued immediately after Creem payment",
          "Full commercial usage rights with no watermarks",
        ],
      };
    case "subscription":
      return {
        planName: variant.billing_period === "year" ? "Pro Annual API" : "Pro Monthly API",
        tagline: "Predictable monthly allocation at our lowest per-image rate.",
        cadence: variant.billing_period === "year" ? "per year" : "per month",
        unitBadge: unitRate,
        headlineDetail: `${includedText} renewed every ${variant.billing_period ?? "month"}`,
        bullets: [
          `${includedText} every ${variant.billing_period ?? "month"} (${unitRate})`,
          "Priority inference queue with 1.2s median latency",
          "Cancel anytime from your Creem billing portal",
          "Bearer API key issued immediately after Creem payment",
          "Full commercial usage rights with no watermarks",
        ],
      };
    case "one_time":
      return {
        planName: "Starter Launch Pack",
        tagline: "A single compact bundle for one landing page, catalog update, or campaign.",
        cadence: `one-time · ${variant.unit}`,
        unitBadge: unitRate,
        headlineDetail: `${includedText} in a single purchase`,
        bullets: [
          `${includedText} (${unitRate})`,
          "Zero recurring charges or subscription lock-in",
          "Covers hero banners, product shots, and social assets",
          "Bearer API key issued immediately after Creem payment",
          "Full commercial usage rights with no watermarks",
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
          "Full commercial usage rights with no watermarks",
        ],
      };
  }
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
  <meta name="description" content="${safeBrand} is a fast, plainly priced REST API for generating production images and brand assets." />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Instrument+Sans:wght@400;500;600;700&family=Instrument+Serif:ital@0;1&display=swap" rel="stylesheet" />
  <style>
    /* 1. Primitive Tokens (8pt spacing scale, closed type scale, warm paper palette) */
    :root {
      --stone-50: #faf9f5;
      --stone-100: #f2f0e9;
      --stone-200: #e4e0d5;
      --stone-300: #d1cbbd;
      --ink-950: #141413;
      --ink-700: #3d3c38;
      --ink-500: #6b6860;
      --accent-600: #b84223;
      --accent-700: #993419;
      --green-700: #1f6b47;
      --green-50: #edf6f1;
      --white: #ffffff;

      --space-1: 4px;
      --space-2: 8px;
      --space-3: 12px;
      --space-4: 16px;
      --space-6: 24px;
      --space-8: 32px;
      --space-12: 48px;
      --space-16: 64px;
      --space-24: 96px;

      --font-display: "Instrument Serif", Georgia, "Times New Roman", serif;
      --font-sans: "Instrument Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;

      --text-xs: 0.75rem;
      --text-sm: 0.875rem;
      --text-base: 1rem;
      --text-lg: 1.125rem;
      --text-2xl: 1.75rem;
      --text-4xl: 3rem;
      --text-5xl: 4rem;

      --radius-sm: 2px;
      --radius-md: 4px;

      /* 2. Semantic Tokens */
      --bg-page: var(--stone-50);
      --bg-surface: var(--white);
      --bg-subtle: var(--stone-100);
      --bg-code: var(--ink-950);
      --text-primary: var(--ink-950);
      --text-secondary: var(--ink-700);
      --text-muted: var(--ink-500);
      --border-subtle: var(--stone-200);
      --border-strong: var(--ink-950);
      --action-primary: var(--ink-950);
      --action-primary-text: var(--stone-50);
      --action-accent: var(--accent-600);
    }

    *, *::before, *::after { box-sizing: border-box; }

    body {
      margin: 0;
      background: var(--bg-page);
      color: var(--text-primary);
      font-family: var(--font-sans);
      font-size: var(--text-base);
      line-height: 1.6;
      -webkit-font-smoothing: antialiased;
    }

    a { color: inherit; text-decoration: none; }

    .container {
      max-width: 1080px;
      margin: 0 auto;
      padding: 0 var(--space-6);
    }

    /* Header */
    .site-header {
      border-bottom: 1px solid var(--border-subtle);
      background: var(--bg-page);
      position: sticky;
      top: 0;
      z-index: 10;
    }

    .nav-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: var(--space-16);
      gap: var(--space-6);
    }

    .wordmark {
      display: inline-flex;
      align-items: baseline;
      gap: var(--space-2);
      font-family: var(--font-sans);
      font-weight: 700;
      font-size: var(--text-lg);
      letter-spacing: -0.025em;
    }

    .wordmark-tag {
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      font-weight: 400;
      color: var(--text-muted);
    }

    .nav-links {
      display: flex;
      align-items: center;
      gap: var(--space-6);
    }

    .nav-link {
      font-size: var(--text-sm);
      font-weight: 500;
      color: var(--text-muted);
      padding: var(--space-1) 0;
      border-bottom: 1px solid transparent;
    }

    .nav-link:hover,
    .nav-link.is-active {
      color: var(--text-primary);
      border-bottom-color: var(--text-primary);
    }

    /* Buttons (strictly flat, architectural radius, zero shadows) */
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: var(--space-2);
      padding: var(--space-3) var(--space-6);
      border-radius: var(--radius-md);
      font-family: var(--font-sans);
      font-size: var(--text-sm);
      font-weight: 600;
      cursor: pointer;
      border: 1px solid var(--border-strong);
      background: transparent;
      color: var(--text-primary);
      transition: background 120ms ease, color 120ms ease;
    }

    .btn:hover {
      background: var(--bg-subtle);
    }

    .btn-primary {
      background: var(--action-primary);
      color: var(--action-primary-text);
      border-color: var(--action-primary);
    }

    .btn-primary:hover {
      background: var(--ink-700);
      border-color: var(--ink-700);
    }

    .btn-sm {
      padding: var(--space-2) var(--space-4);
    }

    .btn-block {
      width: 100%;
      padding: var(--space-4) var(--space-6);
      font-size: var(--text-base);
    }

    /* Typography */
    main {
      padding: var(--space-16) 0 var(--space-24);
    }

    .kicker {
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--action-accent);
      margin: 0 0 var(--space-4);
    }

    h1 {
      font-family: var(--font-display);
      font-size: clamp(2.75rem, 6vw, var(--text-5xl));
      font-weight: 400;
      line-height: 1.04;
      letter-spacing: -0.02em;
      margin: 0 0 var(--space-6);
      max-width: 16ch;
    }

    h1 em {
      font-style: italic;
      color: var(--action-accent);
    }

    h2 {
      font-family: var(--font-display);
      font-size: clamp(1.85rem, 3vw, var(--text-4xl));
      font-weight: 400;
      line-height: 1.1;
      letter-spacing: -0.015em;
      margin: 0 0 var(--space-4);
    }

    h3 {
      font-family: var(--font-sans);
      font-size: var(--text-lg);
      font-weight: 600;
      line-height: 1.3;
      margin: 0 0 var(--space-2);
    }

    .lead {
      font-size: var(--text-lg);
      line-height: 1.65;
      color: var(--text-secondary);
      max-width: 58ch;
      margin: 0 0 var(--space-8);
    }

    .muted { color: var(--text-muted); }
    .mono { font-family: var(--font-mono); }
    .num { font-feature-settings: "tnum" 1; }

    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-4);
    }

    .text-link {
      font-size: var(--text-sm);
      font-weight: 600;
      color: var(--text-primary);
      border-bottom: 1px solid var(--stone-300);
      padding-bottom: 2px;
    }

    .text-link:hover { border-bottom-color: var(--text-primary); }

    /* Sections & Architectural Hairlines */
    .section {
      margin-top: var(--space-16);
      padding-top: var(--space-12);
      border-top: 1px solid var(--border-subtle);
    }

    .spec-strip {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      margin-top: var(--space-12);
      border-top: 1px solid var(--border-strong);
      border-bottom: 1px solid var(--border-subtle);
    }

    .spec-cell {
      padding: var(--space-6) var(--space-4) var(--space-6) 0;
    }

    .spec-cell + .spec-cell {
      padding-left: var(--space-6);
      border-left: 1px solid var(--border-subtle);
    }

    .spec-label {
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: 0.06em;
      margin-bottom: var(--space-2);
    }

    .spec-value {
      font-size: var(--text-2xl);
      font-weight: 600;
      letter-spacing: -0.02em;
      line-height: 1.15;
    }

    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--space-12);
      align-items: start;
    }

    .two-col-wide {
      display: grid;
      grid-template-columns: 1.05fr 0.95fr;
      gap: var(--space-12);
      align-items: start;
    }

    /* Numbered editorial rows */
    .index-list {
      border-top: 1px solid var(--border-subtle);
    }

    .index-row {
      display: grid;
      grid-template-columns: 44px 1fr;
      gap: var(--space-4);
      padding: var(--space-6) 0;
      border-bottom: 1px solid var(--border-subtle);
    }

    .index-num {
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      color: var(--text-muted);
      padding-top: var(--space-1);
    }

    /* Code blocks */
    .code-panel {
      background: var(--bg-code);
      color: var(--stone-50);
      border-radius: var(--radius-md);
      overflow: hidden;
    }

    .code-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: var(--space-3) var(--space-4);
      border-bottom: 1px solid rgba(255, 255, 255, 0.12);
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      color: #a8a49a;
    }

    pre {
      margin: 0;
      padding: var(--space-6);
      overflow-x: auto;
      font-family: var(--font-mono);
      font-size: var(--text-sm);
      line-height: 1.65;
    }

    code {
      font-family: var(--font-mono);
      font-size: 0.9em;
    }

    p code, li code, td code {
      background: var(--bg-subtle);
      padding: 2px 6px;
      border-radius: var(--radius-sm);
      color: var(--text-primary);
    }

    /* Tables */
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: var(--text-sm);
    }

    th, td {
      text-align: left;
      padding: var(--space-3) var(--space-4) var(--space-3) 0;
      border-bottom: 1px solid var(--border-subtle);
      vertical-align: top;
    }

    th {
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-muted);
    }

    td.right, th.right {
      text-align: right;
      padding-right: 0;
    }

    /* Pricing Sheet */
    .plan-sheet {
      background: var(--bg-surface);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-md);
      padding: var(--space-8);
    }

    .plan-header {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: var(--space-4);
      padding-bottom: var(--space-6);
      border-bottom: 1px solid var(--border-subtle);
    }

    .rate-tag {
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      font-weight: 500;
      color: var(--green-700);
      background: var(--green-50);
      padding: var(--space-1) var(--space-2);
      border-radius: var(--radius-sm);
      white-space: nowrap;
    }

    .price-block {
      padding: var(--space-6) 0;
      border-bottom: 1px solid var(--border-subtle);
    }

    .price-figure {
      font-family: var(--font-display);
      font-size: var(--text-5xl);
      line-height: 1;
      letter-spacing: -0.02em;
    }

    .price-cadence {
      font-family: var(--font-mono);
      font-size: var(--text-sm);
      color: var(--text-muted);
      margin-left: var(--space-3);
    }

    .feature-list {
      list-style: none;
      padding: 0;
      margin: var(--space-6) 0 var(--space-8);
    }

    .feature-list li {
      padding: var(--space-2) 0;
      font-size: var(--text-sm);
      color: var(--text-secondary);
      display: flex;
      gap: var(--space-3);
    }

    .feature-list li::before {
      content: "—";
      color: var(--text-muted);
      font-family: var(--font-mono);
    }

    .fine-print {
      font-size: var(--text-xs);
      color: var(--text-muted);
      margin: var(--space-4) 0 0;
    }

    /* API Docs method tag */
    .method-tag {
      display: inline-block;
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      font-weight: 500;
      padding: 2px 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      margin-right: var(--space-2);
    }

    .method-get {
      border-color: var(--green-700);
      color: var(--green-700);
    }

    /* Key Box */
    .key-box {
      background: var(--bg-surface);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-md);
      padding: var(--space-4);
      font-family: var(--font-mono);
      font-size: var(--text-base);
      word-break: break-all;
      margin: var(--space-4) 0 var(--space-6);
    }

    /* Footer */
    .site-footer {
      border-top: 1px solid var(--border-subtle);
      padding: var(--space-8) 0;
      font-size: var(--text-sm);
      color: var(--text-muted);
    }

    .footer-inner {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--space-4);
    }

    @media (max-width: 860px) {
      .spec-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .spec-cell + .spec-cell { padding-left: 0; border-left: none; }
      .spec-cell { border-top: 1px solid var(--border-subtle); }
      .two-col, .two-col-wide { grid-template-columns: 1fr; gap: var(--space-8); }
      .nav-cta { display: none; }
    }
  </style>
</head>
<body>
  <header class="site-header">
    <div class="container nav-bar">
      <a href="/" class="wordmark">${safeBrand} <span class="wordmark-tag">API v1</span></a>
      <nav class="nav-links">
        ${navItem("/", "Overview", "home")}
        ${navItem("/pricing", "Pricing", "pricing")}
        ${navItem("/docs", "Docs", "docs")}
        <a href="/llms.txt" class="nav-link mono">llms.txt</a>
      </nav>
      <a href="/pricing" class="btn btn-primary btn-sm nav-cta">${escapeHtml(ctaLabel)}</a>
    </div>
  </header>

  <main class="container">${body}</main>

  <footer class="site-footer">
    <div class="container footer-inner">
      <div><strong>${safeBrand}</strong> — Image generation REST API · Commercial rights included · 99.95% uptime</div>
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
    <section>
      <p class="kicker">Image Generation API · lumen-flux-pro</p>
      <h1>Production visuals from a single HTTP call, <em>priced plainly.</em></h1>
      <p class="lead">
        ${escapeHtml(brandName)} renders hero banners, studio product shots, and editorial illustrations
        for web apps and autonomous agents. One straightforward plan at <strong>${escapeHtml(priceText)}</strong>
        (${escapeHtml(plan.cadence)}), with instant Bearer API key delivery through Creem.
      </p>
      <div class="actions">
        <a href="/pricing" class="btn btn-primary">Get API key — ${escapeHtml(priceText)}</a>
        <a href="/docs" class="text-link">Read API documentation →</a>
      </div>

      <div class="spec-strip">
        <div class="spec-cell">
          <div class="spec-label">Effective rate</div>
          <div class="spec-value num">${escapeHtml(unitRate)}</div>
        </div>
        <div class="spec-cell">
          <div class="spec-label">Median latency</div>
          <div class="spec-value num">1.2s</div>
        </div>
        <div class="spec-cell">
          <div class="spec-label">Resolution</div>
          <div class="spec-value num">2048×2048</div>
        </div>
        <div class="spec-cell">
          <div class="spec-label">Billing &amp; tax</div>
          <div class="spec-value">Creem MoR</div>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="two-col">
        <div>
          <p class="kicker">Integration</p>
          <h2>Three steps from checkout to your first rendered asset.</h2>
          <p class="muted" style="max-width:48ch; margin:0 0 var(--space-6);">
            No sales calls, no enterprise waitlists, and no SDK lock-in. Works identically from a terminal,
            a backend worker, or an autonomous agent reading <code>/llms.txt</code>.
          </p>

          <div class="index-list">
            <div class="index-row">
              <div class="index-num">01</div>
              <div>
                <h3>Complete checkout on Creem</h3>
                <p class="muted" style="margin:0;">
                  Use <a href="/pricing" class="text-link">/pricing</a> or call <code>POST /api/checkout</code>
                  for a hosted checkout URL. Creem handles invoicing and VAT.
                </p>
              </div>
            </div>
            <div class="index-row">
              <div class="index-num">02</div>
              <div>
                <h3>Receive your Bearer API key</h3>
                <p class="muted" style="margin:0;">
                  Once Creem confirms payment, your key and image balance activate automatically on <code>/success</code>.
                </p>
              </div>
            </div>
            <div class="index-row">
              <div class="index-num">03</div>
              <div>
                <h3>Render with one POST request</h3>
                <p class="muted" style="margin:0;">
                  Pass prompt, dimensions, and style to <code>POST /v1/images/generate</code> and receive a permanent asset URL.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div class="code-panel">
          <div class="code-head">
            <span>POST /v1/images/generate</span>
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
      </div>
    </section>

    <section class="section">
      <div class="two-col">
        <div>
          <p class="kicker">Unit economics</p>
          <h2>Know what a project costs before you run it.</h2>
          <p class="muted" style="max-width:46ch; margin:0 0 var(--space-6);">
            Calculated directly from your ${escapeHtml(unitRate)} rate (${escapeHtml(priceText)} · ${escapeHtml(plan.cadence)}).
            No opaque token multipliers or per-seat markups.
          </p>
          <a href="/pricing" class="btn">Review full plan details</a>
        </div>

        <div>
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
                <td>Full multi-channel brand campaign</td>
                <td class="right mono num">100</td>
                <td class="right mono num"><strong>${escapeHtml(formatEstimateCost(variant, 100))}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="two-col">
        <div>
          <p class="kicker">Technical sheet</p>
          <h2>Built for software that ships without hand-holding.</h2>
        </div>
        <table>
          <tbody>
            <tr><th>Model</th><td><code>lumen-flux-pro</code> (editorial, product photography, UI assets)</td></tr>
            <tr><th>Dimensions</th><td class="mono num">256×256 up to 2048×2048 px</td></tr>
            <tr><th>Authentication</th><td>Single <code>Authorization: Bearer &lt;API_KEY&gt;</code> header</td></tr>
            <tr><th>Agent discovery</th><td>Machine-readable spec served at <a href="/llms.txt" class="text-link mono">/llms.txt</a></td></tr>
            <tr><th>Licensing</th><td>Full commercial ownership included · zero watermarks</td></tr>
            <tr><th>Payments</th><td>Creem Merchant of Record · instant webhook provisioning</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  `;

  return layout(brandName, "Image Generation API", "home", `Get API key · ${priceText}`, body);
}

export function renderPricingPage(brandName: string, variant: Variant): string {
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const plan = describePlan(variant);
  const items = plan.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("");

  const body = `
    <section>
      <p class="kicker">Pricing</p>
      <h1>One clear plan, <em>zero hidden fees.</em></h1>
      <p class="lead">
        Competitive per-image pricing processed securely through Creem. Complete checkout to unlock your
        Bearer API key immediately.
      </p>

      <div class="two-col-wide" style="margin-top:var(--space-8);">
        <div class="plan-sheet">
          <div class="plan-header">
            <div>
              <h2 style="font-size:var(--text-2xl); margin:0 0 var(--space-1);">${escapeHtml(plan.planName)}</h2>
              <p class="muted" style="margin:0; font-size:var(--text-sm);">${escapeHtml(plan.tagline)}</p>
            </div>
            <span class="rate-tag num">${escapeHtml(plan.unitBadge)}</span>
          </div>

          <div class="price-block">
            <span class="price-figure num">${escapeHtml(priceText)}</span>
            <span class="price-cadence">${escapeHtml(plan.cadence)}</span>
            <p style="margin:var(--space-3) 0 0; font-size:var(--text-sm); font-weight:600;">${escapeHtml(plan.headlineDetail)}</p>
          </div>

          <ul class="feature-list">${items}</ul>

          <form method="POST" action="/checkout">
            <button type="submit" class="btn btn-primary btn-block">Continue to Creem checkout →</button>
          </form>
          <p class="fine-print">
            Merchant of Record: <strong>Creem</strong> (global tax &amp; receipts handled automatically).
            Programmatic checkout available at <code>POST /api/checkout</code>.
          </p>
        </div>

        <div>
          <h3 style="margin-bottom:var(--space-4);">Real project cost ledger</h3>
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

          <div class="index-list" style="margin-top:var(--space-8);">
            <div class="index-row">
              <div class="index-num">Q1</div>
              <div>
                <h3 style="font-size:var(--text-base);">When do I get my API key?</h3>
                <p class="muted" style="margin:0; font-size:var(--text-sm);">
                  Immediately. As soon as Creem confirms payment, your key appears on <code>/success</code> and is ready to call.
                </p>
              </div>
            </div>
            <div class="index-row">
              <div class="index-num">Q2</div>
              <div>
                <h3 style="font-size:var(--text-base);">Do I own commercial rights to generated images?</h3>
                <p class="muted" style="margin:0; font-size:var(--text-sm);">
                  Yes. Every asset rendered through ${escapeHtml(brandName)} includes full commercial usage rights and zero watermarks.
                </p>
              </div>
            </div>
            <div class="index-row">
              <div class="index-num">Q3</div>
              <div>
                <h3 style="font-size:var(--text-base);">How do I inspect remaining balance?</h3>
                <p class="muted" style="margin:0; font-size:var(--text-sm);">
                  Call <code>GET /v1/account</code> with your Bearer key at any time to check remaining units and status.
                </p>
              </div>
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
    <section>
      <p class="kicker">API Reference · v1</p>
      <h1>${escapeHtml(brandName)} Documentation</h1>
      <p class="lead">
        Authenticate with the Bearer token provisioned after checkout and generate images over plain HTTPS.
        A condensed plain-text spec is available at <a href="/llms.txt" class="text-link mono">/llms.txt</a>.
      </p>
    </section>

    <section class="section">
      <div class="two-col">
        <div>
          <h3><span class="method-tag">POST</span><code>/api/checkout</code></h3>
          <p class="muted">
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
          <p class="muted">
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
          <p class="muted">
            Generates a visual asset from a prompt and returns a permanent hosted asset URL plus inline base64 data URI.
          </p>
          <table style="margin-top:var(--space-6);">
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
        <p class="kicker" style="color:var(--green-700);">Order confirmed · API key active</p>
        <h1>Your ${escapeHtml(params.brandName)} key is ready.</h1>
        <p class="lead">${escapeHtml(params.statusMessage)}</p>

        <div class="plan-sheet" style="max-width:760px;">
          <div class="plan-header">
            <strong>Bearer API Key</strong>
            <span class="rate-tag num">${escapeHtml(remaining)}</span>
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
        <p class="kicker">Payment confirmation pending</p>
        <h1>Confirming your Creem order.</h1>
        <p class="lead">${escapeHtml(params.statusMessage)}</p>
        <div class="actions">
          <a href="" class="btn btn-primary">Refresh order status</a>
          <a href="/docs" class="text-link">Read API docs →</a>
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
    "> Plainly priced, fast AI image generation REST API for web apps and autonomous agents.",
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
