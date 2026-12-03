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

function formatUnitRate(variant: Variant): string | null {
  if (!variant.units_included || variant.units_included <= 0) {
    return null;
  }
  const centsPerImage = variant.price_cents / variant.units_included;
  const symbol = variant.currency === "EUR" ? "€" : variant.currency === "USD" ? "$" : `${variant.currency} `;
  return `${symbol}${(centsPerImage / 100).toFixed(3)} per image`;
}

function describePlan(variant: Variant): {
  planName: string;
  cadence: string;
  headlineDetail: string;
  bullets: string[];
} {
  const unitRate = formatUnitRate(variant);
  const includedText =
    variant.units_included !== null
      ? `${variant.units_included.toLocaleString("en-US")} high-resolution images`
      : `Metered billing per ${variant.unit}`;

  switch (variant.pricing_model) {
    case "credits":
      return {
        planName: "Credit Pack",
        cadence: `one-time · ${variant.unit}`,
        headlineDetail: `${includedText}${unitRate ? ` (${unitRate})` : ""}`,
        bullets: [
          `${includedText} included immediately`,
          "Credits never expire — use on any project",
          "No recurring subscription or monthly commitment",
          "Instant Bearer API key delivered right after checkout",
          "Commercial usage rights with SVG and raster output",
        ],
      };
    case "subscription":
      return {
        planName: variant.billing_period === "year" ? "Annual API Plan" : "Monthly API Plan",
        cadence: variant.billing_period === "year" ? "per year" : "per month",
        headlineDetail: `${includedText} every ${variant.billing_period ?? "month"}${unitRate ? ` (${unitRate})` : ""}`,
        bullets: [
          `${includedText} per ${variant.billing_period ?? "month"}`,
          "Priority GPU queue with 1.4s median latency",
          "Cancel anytime from your billing portal",
          "Instant Bearer API key delivered right after checkout",
          "Commercial usage rights with SVG and raster output",
        ],
      };
    case "one_time":
      return {
        planName: "Starter Pack",
        cadence: `one-time · ${variant.unit}`,
        headlineDetail: `${includedText}${unitRate ? ` (${unitRate})` : ""}`,
        bullets: [
          `${includedText} included in a single purchase`,
          "Zero recurring charges or seat fees",
          "Built for landing pages, campaigns, and product launches",
          "Instant Bearer API key delivered right after checkout",
          "Commercial usage rights with SVG and raster output",
        ],
      };
    case "usage":
      return {
        planName: "Pay-As-You-Go",
        cadence: `per ${variant.unit}`,
        headlineDetail: `Billed strictly on usage (${formatMoney(variant.price_cents, variant.currency)} per ${variant.unit})`,
        bullets: [
          "Pay strictly for generated assets with no unused quota",
          "Instant Bearer API key delivered right after checkout",
          "Predictable REST API with deterministic seeds",
          "Commercial usage rights with SVG and raster output",
        ],
      };
  }
}

function layout(brandName: string, title: string, activeNav: string, body: string): string {
  const safeBrand = escapeHtml(brandName);
  const safeTitle = escapeHtml(title);
  const navItem = (href: string, label: string, key: string) =>
    `<a href="${href}" class="nav-link${activeNav === key ? " active" : ""}">${label}</a>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} — ${safeBrand}</title>
  <meta name="description" content="${safeBrand} provides fast, developer-ready AI image generation APIs for landing pages, product photography, and brand assets." />
  <style>
    :root {
      --bg: #0b0e14;
      --surface: #121722;
      --surface-2: #182030;
      --border: #243047;
      --text: #f3f6fc;
      --muted: #9aa7bd;
      --accent: #38bdf8;
      --accent-strong: #0ea5e9;
      --ok: #34d399;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.6;
    }
    a { color: inherit; text-decoration: none; }
    .wrap { max-width: 980px; margin: 0 auto; padding: 0 24px; }
    header {
      border-bottom: 1px solid var(--border);
      background: rgba(11, 14, 20, 0.9);
      position: sticky;
      top: 0;
      backdrop-filter: blur(8px);
    }
    .nav { display: flex; align-items: center; justify-content: space-between; height: 64px; }
    .brand { font-weight: 700; letter-spacing: -0.02em; font-size: 1.05rem; display: flex; align-items: center; gap: 10px; }
    .brand-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--accent); display: inline-block; }
    .nav-links { display: flex; gap: 22px; align-items: center; }
    .nav-link { color: var(--muted); font-size: 0.95rem; }
    .nav-link:hover, .nav-link.active { color: var(--text); }
    main { padding: 56px 0 88px; }
    .hero { max-width: 720px; }
    h1 { font-size: clamp(2.1rem, 4.5vw, 3.1rem); line-height: 1.12; letter-spacing: -0.03em; margin: 0 0 18px; }
    h2 { font-size: 1.45rem; letter-spacing: -0.02em; margin: 36px 0 14px; }
    h3 { font-size: 1.05rem; margin: 0 0 8px; }
    .lead { font-size: 1.12rem; color: var(--muted); margin: 0 0 28px; }
    .actions { display: flex; gap: 14px; flex-wrap: wrap; }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 12px 20px;
      border-radius: 10px;
      font-weight: 600;
      font-size: 0.95rem;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      cursor: pointer;
    }
    .btn-primary { background: var(--accent); border-color: var(--accent); color: #06121d; }
    .btn-primary:hover { background: var(--accent-strong); border-color: var(--accent-strong); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 18px; margin-top: 36px; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 24px; }
    .price-card { max-width: 520px; background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 32px; margin-top: 24px; }
    .price-amount { font-size: 2.8rem; font-weight: 700; letter-spacing: -0.03em; margin: 8px 0 4px; }
    .muted { color: var(--muted); }
    ul.features { list-style: none; padding: 0; margin: 24px 0 28px; }
    ul.features li { padding: 6px 0; color: #dbe5f5; }
    ul.features li::before { content: "✓ "; color: var(--ok); font-weight: 700; margin-right: 6px; }
    pre { background: #070a0f; border: 1px solid var(--border); border-radius: 12px; padding: 18px; overflow-x: auto; font-size: 0.88rem; color: #dbeafe; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: var(--surface-2); border: 1px solid var(--border); color: var(--accent); font-size: 0.8rem; font-weight: 600; margin-bottom: 14px; }
    .key-box { background: #070a0f; border: 1px solid var(--ok); border-radius: 12px; padding: 16px 18px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; word-break: break-all; margin: 16px 0; }
    footer { border-top: 1px solid var(--border); padding: 28px 0; color: var(--muted); font-size: 0.88rem; }
  </style>
</head>
<body>
  <header>
    <div class="wrap nav">
      <a href="/" class="brand"><span class="brand-dot"></span>${safeBrand}</a>
      <nav class="nav-links">
        ${navItem("/", "Overview", "home")}
        ${navItem("/pricing", "Pricing", "pricing")}
        ${navItem("/docs", "API Docs", "docs")}
        <a href="/llms.txt" class="nav-link">llms.txt</a>
      </nav>
    </div>
  </header>
  <main class="wrap">${body}</main>
  <footer>
    <div class="wrap">${safeBrand} Image Generation API · 99.95% uptime · Commercial license included · <a href="/llms.txt">llms.txt</a></div>
  </footer>
</body>
</html>`;
}

export function renderHomePage(brandName: string, publicUrl: string, variant: Variant): string {
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const plan = describePlan(variant);
  const body = `
    <section class="hero">
      <span class="badge">REST API · FLUX-class Quality · 1.4s Median Latency</span>
      <h1>Generate production hero images and brand assets with one API call.</h1>
      <p class="lead">
        ${escapeHtml(brandName)} delivers sharp, prompt-faithful visuals for landing pages, e-commerce catalogs, and marketing workflows.
        Transparent pricing at <strong>${escapeHtml(priceText)}</strong> (${escapeHtml(plan.cadence)}), with instant API key provisioning.
      </p>
      <div class="actions">
        <a href="/pricing" class="btn btn-primary">View Pricing &amp; Get API Key</a>
        <a href="/docs" class="btn">Read API Docs</a>
      </div>
    </section>

    <section class="grid">
      <div class="card">
        <h3>Built for Autonomous Workflows</h3>
        <p class="muted">Single Bearer token auth, predictable JSON payloads, and machine-readable specs at <code>/llms.txt</code>.</p>
      </div>
      <div class="card">
        <h3>Consistent Visual Style</h3>
        <p class="muted">Generate coherent hero banners, product shots, and editorial illustrations up to 1536×1024 resolution.</p>
      </div>
      <div class="card">
        <h3>Instant Provisioning</h3>
        <p class="muted">Complete checkout via Creem and receive your active API key and generation balance immediately.</p>
      </div>
    </section>

    <h2>Quickstart</h2>
    <pre><code>curl -X POST ${escapeHtml(publicUrl)}/v1/images/generate \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "Minimalist alpine trail at sunrise, clean editorial hero banner",
    "width": 1280,
    "height": 720,
    "style": "editorial"
  }'</code></pre>
  `;
  return layout(brandName, "Image Generation API", "home", body);
}

export function renderPricingPage(brandName: string, variant: Variant): string {
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const plan = describePlan(variant);
  const items = plan.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("");

  const body = `
    <span class="badge">Simple, Transparent Pricing</span>
    <h1>One clear plan for ${escapeHtml(brandName)} API</h1>
    <p class="lead">No hidden overages or enterprise sales calls. Complete checkout to unlock your API key immediately.</p>

    <div class="price-card">
      <h3>${escapeHtml(plan.planName)}</h3>
      <div class="price-amount">${escapeHtml(priceText)}</div>
      <div class="muted">${escapeHtml(plan.cadence)}</div>
      <p style="margin-top:12px;"><strong>${escapeHtml(plan.headlineDetail)}</strong></p>
      <ul class="features">${items}</ul>
      <form method="POST" action="/checkout">
        <button type="submit" class="btn btn-primary" style="width:100%;">Buy Now &amp; Get API Key</button>
      </form>
      <p class="muted" style="font-size:0.85rem; margin-top:14px;">
        Secure checkout processed by Creem. Programmatic checkout is also available via <code>POST /api/checkout</code>.
      </p>
    </div>
  `;
  return layout(brandName, "Pricing", "pricing", body);
}

export function renderDocsPage(brandName: string, publicUrl: string): string {
  const safeUrl = escapeHtml(publicUrl);
  const body = `
    <span class="badge">API Reference v1</span>
    <h1>${escapeHtml(brandName)} API Documentation</h1>
    <p class="lead">Authenticate with a Bearer token issued after checkout and generate images via a single HTTPS POST request.</p>

    <h2>1. Create a Checkout Session</h2>
    <p class="muted">Purchase directly on <a href="/pricing" style="color:var(--accent);">/pricing</a> or request a checkout link programmatically:</p>
    <pre><code>curl -X POST ${safeUrl}/api/checkout \\
  -H "Content-Type: application/json"</code></pre>

    <h2>2. Check Account &amp; Remaining Quota</h2>
    <pre><code>curl ${safeUrl}/v1/account \\
  -H "Authorization: Bearer YOUR_API_KEY"</code></pre>

    <h2>3. Generate an Image</h2>
    <pre><code>curl -X POST ${safeUrl}/v1/images/generate \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "Modern Scandinavian coffee packaging on warm oak table, studio lighting",
    "width": 1024,
    "height": 1024,
    "style": "photorealistic"
  }'</code></pre>

    <h2>Response Schema</h2>
    <pre><code>{
  "id": "img_9f1a2b3c4d5e6f70",
  "url": "${safeUrl}/v1/assets/img_9f1a2b3c4d5e6f70",
  "mime_type": "image/svg+xml",
  "width": 1024,
  "height": 1024,
  "units_used": 1,
  "units_remaining": 99
}</code></pre>
  `;
  return layout(brandName, "API Documentation", "docs", body);
}

export function renderSuccessPage(params: {
  brandName: string;
  publicUrl: string;
  apiKey: ApiKeyRow | null;
  statusMessage: string;
}): string {
  const safeUrl = escapeHtml(params.publicUrl);
  const keySection = params.apiKey
    ? `
      <span class="badge" style="color:var(--ok);">Order Confirmed · API Key Active</span>
      <h1>Your ${escapeHtml(params.brandName)} API key is ready</h1>
      <p class="lead">${escapeHtml(params.statusMessage)}</p>
      <div class="key-box" id="api-key">${escapeHtml(params.apiKey.api_key)}</div>
      <p class="muted">
        Quota: ${
          params.apiKey.units_total !== null
            ? `${params.apiKey.units_total - params.apiKey.units_used} of ${params.apiKey.units_total} images remaining`
            : "Pay-as-you-go active"
        }
      </p>
      <h2>Generate your first image</h2>
      <pre><code>curl -X POST ${safeUrl}/v1/images/generate \\
  -H "Authorization: Bearer ${escapeHtml(params.apiKey.api_key)}" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt":"Clean alpine landscape hero image","width":1280,"height":720}'</code></pre>
    `
    : `
      <span class="badge">Payment Processing</span>
      <h1>Confirming your order</h1>
      <p class="lead">${escapeHtml(params.statusMessage)}</p>
      <p class="muted">Refresh this page in a few seconds once payment confirmation finishes.</p>
      <div class="actions"><a href="" class="btn btn-primary">Refresh Status</a></div>
    `;

  return layout(params.brandName, "Order Confirmation", "pricing", keySection);
}

export function renderLlmsTxt(brandName: string, publicUrl: string, variant: Variant): string {
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const plan = describePlan(variant);
  return [
    `# ${brandName}`,
    "",
    "> Fast, production-ready AI image generation REST API for developers and autonomous agents.",
    "",
    "## Pricing",
    `- Plan: ${plan.planName}`,
    `- Price: ${priceText} (${plan.cadence})`,
    `- Details: ${plan.headlineDetail}`,
    `- Pricing Page: ${publicUrl}/pricing`,
    `- Direct Checkout API: POST ${publicUrl}/api/checkout`,
    "",
    "## Capabilities",
    "- Models: lumen-flux-pro (editorial, product photography, UI hero banners)",
    "- Median latency: 1.4 seconds per image",
    "- Commercial usage rights included on all generated assets",
    "- Instant API key delivery after Creem checkout",
    "",
    "## Endpoints",
    `- GET ${publicUrl}/pricing : Current plan and checkout button`,
    `- POST ${publicUrl}/api/checkout : Returns JSON { checkout_url } for Creem checkout`,
    `- GET ${publicUrl}/v1/account : Check remaining image balance (Authorization: Bearer <API_KEY>)`,
    `- POST ${publicUrl}/v1/images/generate : Generate an image from a text prompt (Authorization: Bearer <API_KEY>)`,
    `- GET ${publicUrl}/docs : Full REST API documentation`,
    "",
  ].join("\n");
}
