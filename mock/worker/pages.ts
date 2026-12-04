import type { Variant } from "@arctic/contracts";
import type { ApiKeyRow } from "./db.ts";

export function escapeHtml(text: string): string {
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

function renderArtCarousel(): string {
  const slides: Array<{
    id: string;
    prompt: string;
    dims: string;
    image: string;
  }> = [
    {
      id: "ribbons",
      prompt: "Pleated iridescent silk waves in vermilion, magenta, and amber on warm cream",
      dims: "1536×1024",
      image: "/gallery/ribbons.jpg",
    },
    {
      id: "horizon",
      prompt: "Psychedelic liquid desert sunset with melted cobalt, coral, and tangerine strata",
      dims: "1024×1024",
      image: "/gallery/horizon.jpg",
    },
    {
      id: "optics",
      prompt: "Kinetic op-art concentric rings bending into electric cobalt, rose, and saffron",
      dims: "1024×1024",
      image: "/gallery/optics.jpg",
    },
    {
      id: "portal",
      prompt: "Nested refractive glass arches casting prismatic coral and turquoise shadows",
      dims: "1536×1024",
      image: "/gallery/portal.jpg",
    },
    {
      id: "contours",
      prompt: "Flowing psychedelic topographic contours in ultraviolet, acid lime, and coral",
      dims: "1280×960",
      image: "/gallery/contours.jpg",
    },
    {
      id: "chrome",
      prompt: "Floating iridescent orb above sunlit pastel monoliths, editorial art direction",
      dims: "1024×1024",
      image: "/gallery/chrome.jpg",
    },
  ];

  const renderSet = (ariaHidden: boolean) =>
    slides
      .map(
        (s) => `
          <figure class="carousel-card"${ariaHidden ? ' aria-hidden="true"' : ""}>
            <div class="carousel-art"><img src="${escapeHtml(s.image)}" alt="${ariaHidden ? "" : escapeHtml(s.prompt)}" decoding="async" /></div>
            <figcaption class="carousel-caption">
              <span class="carousel-prompt">“${escapeHtml(s.prompt)}”</span>
              <span class="carousel-dims mono">${escapeHtml(s.dims)}</span>
            </figcaption>
          </figure>
        `,
      )
      .join("");

  return `
    <section class="carousel-section" aria-label="Generated image gallery">
      <div class="carousel-viewport">
        <div class="carousel-track">
          ${renderSet(false)}
          ${renderSet(true)}
        </div>
      </div>
    </section>
  `;
}

/**
 * The per-image price. A dynamic price (set from a Calibre swarm run) gets the highlighted block;
 * a price set by hand on /admin is shown plainly.
 */
function renderPerImagePrice(variant: Variant, dynamic: boolean): string {
  const units = variant.units_included ?? 0;
  if (units <= 0) return "";
  const perImage = variant.price_cents / 100 / units;
  if (!dynamic) {
    return `
    <div class="plain-rate">
      <span class="plain-rate-value num">${escapeHtml(currencySymbol(variant.currency))}${perImage.toFixed(3)}</span>
      <span class="dyn-unit">per image</span>
    </div>`;
  }
  return `
    <div class="dyn-price">
      <span class="dyn-tag"><span class="dyn-dot" aria-hidden="true"></span>Dynamic price</span>
      <span class="dyn-row">
        <span class="dyn-value num">${escapeHtml(currencySymbol(variant.currency))}${perImage.toFixed(3)}</span>
        <span class="dyn-unit">per image</span>
      </span>
    </div>`;
}

function renderPricingCardsGrid(variant: Variant, compact: boolean, dynamic: boolean): string {
  const activeSlot = getActiveTierSlot(variant.pricing_model);
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const sym = currencySymbol(variant.currency);
  const plan = describePlan(variant);

  const cards: Array<{
    slot: PricingTierSlot;
    title: string;
    subtitle: string;
    placeholderPrice: string;
    placeholderCadence: string;
    placeholderNote: string;
    defaultBullets: string[];
    activeCta: string;
  }> = [
    {
      slot: "per_image",
      title: "Pay per Image",
      subtitle: "Pay only for the images generated. Ideal for occasional or unpredictable agent workloads.",
      placeholderPrice: `${sym}0.05`,
      placeholderCadence: "per image",
      placeholderNote: "Pay-per-image pack · no fixed monthly fee",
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
      placeholderPrice: `${sym}29.00`,
      placeholderCadence: "per month",
      placeholderNote: `${sym}0.019 / image · 1,500 images / month`,
      defaultBullets: [
        "1,500 high-resolution images per month",
        "Priority queue with 1.2s median latency",
        "Automated invoicing through Creem",
      ],
      activeCta: "Select Monthly Plan",
    },
    {
      slot: "usage",
      title: "Usage-Based Pricing",
      subtitle: "Pay according to actual resource consumption. Ideal for variable or high-volume workloads.",
      placeholderPrice: `${sym}0.04`,
      placeholderCadence: "per metered call",
      placeholderNote: "Scales with consumption · billed per call",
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
        ? `<span class="tier-state tier-state-active">Available now</span>`
        : `<span class="tier-state">Preview</span>`;

      const priceHtml = isActive
        ? `
          ${renderPerImagePrice(variant, dynamic)}
          <div class="tier-price-row">
            <span class="tier-price tier-price-pack num">${escapeHtml(priceText)}</span>
            <span class="tier-cadence">${escapeHtml(plan.cadence)}</span>
          </div>
          <p class="tier-meta mono num">${escapeHtml(plan.unitBadge)} · ${escapeHtml(plan.planName)}</p>
        `
        : `
          <div class="tier-price-row">
            <span class="tier-price num">${escapeHtml(card.placeholderPrice)}</span>
            <span class="tier-cadence">${escapeHtml(card.placeholderCadence)}</span>
          </div>
          <p class="tier-meta mono num">${escapeHtml(card.placeholderNote)}</p>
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

  return `<div class="pricing-grid">${html}</div>`;
}

export interface LayoutMeta {
  description: string;
  footer: string;
  cta: string;
}

export function layout(
  brandName: string,
  title: string,
  activeNav: string,
  ctaHref: string,
  body: string,
  meta: LayoutMeta = {
    description: `${brandName} is an agent-native AI image-generation marketplace and REST API for autonomous workflows.`,
    footer: "Agent-native AI image generation · Commercial rights included · 99.95% uptime",
    cta: "Try it out",
  },
): string {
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
  <meta name="description" content="${escapeHtml(meta.description)}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #ffffff;
      --bg-warm: #faf3ec;
      --bg-code: #f6f4f0;
      --ink: #111111;
      --ink-secondary: #4a4a52;
      --ink-muted: #767680;
      --border: #e7e2dc;
      --border-strong: #111111;
      --accent: #d90479;
      --accent-warm: #ea580c;

      --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;

      --radius: 14px;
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

    /* Header — clean, minimal, single solid pill CTA */
    .site-header {
      background: rgba(255, 255, 255, 0.9);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--border);
      position: sticky;
      top: 0;
      z-index: 30;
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

    .brand-mark {
      width: 24px;
      height: 24px;
      border-radius: 7px;
      background: linear-gradient(135deg, #ff3d68 0%, #ff7a18 52%, #7209b7 100%);
      display: inline-block;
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

    /* Buttons */
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 10px 22px;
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
      padding: 8px 18px;
      font-size: 13.5px;
    }

    .btn-block {
      width: 100%;
    }

    .text-link {
      font-size: 14px;
      font-weight: 600;
      color: var(--ink);
      border-bottom: 1px solid rgba(17, 17, 17, 0.25);
      padding-bottom: 2px;
    }

    .text-link:hover {
      border-bottom-color: var(--ink);
    }

    /* Artistic warm-chromatic hero wash (clean, airy, zero clutter) */
    .hero-canvas {
      background: linear-gradient(155deg, #fdf3ea 0%, #fae4d7 48%, #f3e8fa 100%);
      border-bottom: 1px solid var(--border);
      padding: 40px 0 36px;
    }

    .hero-top {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 32px;
      flex-wrap: wrap;
    }

    .hero-copy {
      max-width: 650px;
    }

    .eyebrow {
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: var(--accent);
      margin: 0 0 10px;
    }

    h1 {
      font-size: clamp(2.25rem, 4.6vw, 3.45rem);
      font-weight: 700;
      line-height: 1.06;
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
      gap: 16px;
      flex-wrap: wrap;
    }

    /* Rolling artistic image + prompt carousel right before pricing */
    .carousel-section {
      padding: 28px 0 0;
      overflow: hidden;
    }

    .carousel-viewport {
      width: 100%;
      overflow: hidden;
      mask-image: linear-gradient(to right, transparent 0%, #000 5%, #000 95%, transparent 100%);
      -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 5%, #000 95%, transparent 100%);
    }

    .carousel-track {
      display: flex;
      gap: 18px;
      width: max-content;
      animation: lumen-roll 44s linear infinite;
    }

    .carousel-track:hover {
      animation-play-state: paused;
    }

    @keyframes lumen-roll {
      from { transform: translateX(0); }
      to { transform: translateX(calc(-50% - 9px)); }
    }

    .carousel-card {
      margin: 0;
      width: 310px;
      flex-shrink: 0;
    }

    .carousel-art {
      width: 310px;
      height: 206px;
      border-radius: var(--radius);
      overflow: hidden;
      background: #ffffff;
    }

    .carousel-art img,
    .carousel-art svg {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .carousel-caption {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
      margin-top: 9px;
      padding: 0 2px;
    }

    .carousel-prompt {
      font-size: 12.5px;
      line-height: 1.4;
      color: var(--ink-secondary);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }

    .carousel-dims {
      font-size: 11px;
      color: var(--ink-muted);
      white-space: nowrap;
      padding-top: 2px;
    }

    /* Pricing band — clean & immediately readable */
    .pricing-band {
      padding: 40px 0 56px;
      background: var(--bg);
      scroll-margin-top: 72px;
    }

    .pricing-header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      margin-bottom: 20px;
    }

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
      background: #fffdfb;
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

    .plain-rate {
      display: flex;
      align-items: baseline;
      gap: 8px;
      margin-bottom: 8px;
    }

    .plain-rate-value {
      font-size: 2.1rem;
      font-weight: 700;
      line-height: 1;
      letter-spacing: -0.03em;
      color: var(--ink);
    }

    .tier-price-pack {
      font-size: 1.3rem;
      color: var(--ink-secondary);
    }

    .dyn-price {
      display: flex;
      flex-direction: column;
      gap: 7px;
      margin-bottom: 10px;
      padding: 12px 14px;
      border-radius: 12px;
      background: linear-gradient(135deg, rgba(255, 61, 104, 0.08) 0%, rgba(255, 122, 24, 0.07) 52%, rgba(114, 9, 183, 0.08) 100%);
      border: 1px solid rgba(114, 9, 183, 0.22);
    }

    .dyn-tag {
      align-self: flex-start;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: 999px;
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #fff;
      background: linear-gradient(135deg, #ff3d68 0%, #ff7a18 52%, #7209b7 100%);
    }

    .dyn-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #fff;
      animation: dyn-pulse 1.6s ease-in-out infinite;
    }

    @keyframes dyn-pulse {
      50% {
        opacity: 0.3;
      }
    }

    .dyn-row {
      display: flex;
      align-items: baseline;
      gap: 8px;
    }

    .dyn-value {
      font-size: 2.4rem;
      font-weight: 800;
      line-height: 1;
      letter-spacing: -0.03em;
      background: linear-gradient(135deg, #ff3d68 0%, #ff7a18 52%, #7209b7 100%);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
    }

    .dyn-unit {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--ink-muted);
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

    /* Main Content — open whitespace, zero card clutter */
    .page-body {
      padding: 48px 0 88px;
    }

    .section {
      padding-top: 52px;
      border-top: 1px solid var(--border);
    }

    .section + .section {
      margin-top: 56px;
    }

    .section-first {
      padding-top: 0;
      border-top: none;
    }

    h2 {
      font-size: clamp(1.55rem, 2.5vw, 2.05rem);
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
      margin: 0 0 30px;
      color: var(--ink-secondary);
      font-size: 15px;
    }

    /* Workflow — simple 4-column typographic strip */
    .workflow-row {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 28px;
    }

    .workflow-num {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--accent-warm);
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

    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 44px;
      align-items: start;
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

    /* Open tables */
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
      .two-col { grid-template-columns: 1fr; gap: 32px; }
    }

    @media (max-width: 600px) {
      .workflow-row { grid-template-columns: 1fr; }
      .nav-cta { display: none; }
      .carousel-card { width: 260px; }
      .carousel-art { width: 260px; height: 174px; }
    }

    @media (prefers-reduced-motion: reduce) {
      .carousel-track { animation: none; }
      .carousel-viewport { overflow-x: auto; }
    }
  </style>
</head>
<body>
  <header class="site-header">
    <div class="container nav-bar">
      <a href="/" class="brand">
        <span class="brand-mark" aria-hidden="true"></span>
        <span>${safeBrand}</span>
      </a>
      <nav class="nav-links" aria-label="Primary">
        ${navItem("/", "Overview", "home")}
        ${navItem("/pricing", "Pricing", "pricing")}
        ${navItem("/docs", "Docs", "docs")}
        <a href="/llms.txt" class="nav-link mono">llms.txt</a>
      </nav>
      <a href="${escapeHtml(ctaHref)}" class="btn btn-primary btn-sm nav-cta">${escapeHtml(meta.cta)}</a>
    </div>
  </header>

  <main>${body}</main>

  <footer class="site-footer">
    <div class="container footer-inner">
      <div><strong style="color:var(--ink);">${safeBrand}</strong> — ${escapeHtml(meta.footer)}</div>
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

export function renderHomePage(
  brandName: string,
  publicUrl: string,
  variant: Variant,
  dynamic = false,
): string {
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const unitRate = formatUnitRate(variant);
  const plan = describePlan(variant);
  const remainingAfterFirst = variant.units_included !== null ? Math.max(0, variant.units_included - 1) : 99;

  const body = `
    <div class="hero-canvas">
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
            <a href="#pricing-models" class="btn btn-primary">Try it out</a>
            <a href="/docs" class="text-link">Connect an agent →</a>
          </div>
        </section>
      </div>

      ${renderArtCarousel()}
    </div>

    <section class="pricing-band" id="pricing-models" aria-label="Pricing models">
      <div class="container">
        <div class="pricing-header">
          <div>
            <p class="eyebrow" style="margin-bottom:4px;">Pricing Models</p>
            <h2 style="margin:0;">Three ways for agents to buy.</h2>
          </div>
          <a href="/pricing" class="text-link">Full plan details →</a>
        </div>
        ${renderPricingCardsGrid(variant, true, dynamic)}
      </div>
    </section>

    <div class="page-body" style="padding-top:0;">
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
          <div class="two-col">
            <div>
              <p class="eyebrow">API · lumen-flux-pro</p>
              <h2>Single endpoint, predictable JSON.</h2>
              <p class="muted" style="margin:0 0 22px;">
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
    "prompt": "Pleated iridescent silk waves in vermilion, magenta, and amber",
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

  return layout(brandName, "AI Image Generation, Built for Agents", "home", "#pricing-models", body);
}

export function renderPricingPage(brandName: string, variant: Variant, dynamic = false): string {
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const plan = describePlan(variant);
  const items = plan.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("");

  const body = `
    <div class="hero-canvas">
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
      </div>
    </div>

    <section class="pricing-band" id="pricing-models" aria-label="Pricing models">
      <div class="container">
        ${renderPricingCardsGrid(variant, false, dynamic)}
      </div>
    </section>

    <div class="page-body" style="padding-top:0;">
      <div class="container">
        <section class="section">
          <div class="two-col">
            <div class="plan-detail-box">
              <p class="eyebrow">Current Offering</p>
              <h2>${escapeHtml(plan.planName)}</h2>
              <p class="muted" style="margin:0 0 18px;">${escapeHtml(plan.tagline)}</p>

              <div class="tier-pricing">
                ${renderPerImagePrice(variant, dynamic)}
                <div class="tier-price-row">
                  <span class="tier-price tier-price-pack num">${escapeHtml(priceText)}</span>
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
                Agent-ready checkout: one <code>POST /api/checkout</code> call returns a Creem checkout link, with no account and no CAPTCHA. Steps in <a href="/llms.txt">/llms.txt</a>.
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

  return layout(brandName, "Pricing", "pricing", "#pricing-models", body);
}

export function renderDocsPage(brandName: string, publicUrl: string): string {
  const safeUrl = escapeHtml(publicUrl);
  const body = `
    <div class="hero-canvas">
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
        <section class="section section-first">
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

  return layout(brandName, "API Documentation", "docs", "/#pricing-models", body);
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
  -d '{"prompt":"Pleated iridescent silk waves in vermilion and amber","width":1536,"height":1024}'</code></pre>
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

  return layout(params.brandName, "Order Confirmation", "pricing", "/#pricing-models", body);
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
    "## Agent-Ready Checkout (Creem)",
    "Buy with HTTP calls. No account, no signup form, no CAPTCHA. Creem is the Merchant of Record.",
    `1. POST ${publicUrl}/api/checkout with JSON {"customer_email": "<your work email>"} (body optional).`,
    "   Reply: { checkout_id, checkout_url, order_id, order_status_url }",
    "2. Open checkout_url and pay with your card on Creem's hosted checkout page.",
    '3. GET order_status_url until status is "paid". The reply includes api_key.',
    `4. Call POST ${publicUrl}/v1/images/generate with Authorization: Bearer <api_key>.`,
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
    `- POST ${publicUrl}/api/checkout : Returns JSON { checkout_id, checkout_url, order_id, order_status_url }`,
    `- GET ${publicUrl}/api/orders/{order_id} : Order status; includes api_key once paid`,
    `- GET ${publicUrl}/v1/account : Check remaining image quota (Authorization: Bearer <API_KEY>)`,
    `- POST ${publicUrl}/v1/images/generate : Generate an image from prompt/width/height/style (Authorization: Bearer <API_KEY>)`,
    `- GET ${publicUrl}/docs : Complete REST API reference`,
    "",
  ].join("\n");
}

/** The three plan cards on /pricing, and the pricing model each one sells when it is made live. */
const ADMIN_PLANS: Array<{
  slot: PricingTierSlot;
  title: string;
  subtitle: string;
  model: Variant["pricing_model"];
  defaultPerImage: number;
  defaultUnits: number;
  unitsLabel: string;
}> = [
  {
    slot: "per_image",
    title: "Pay per Image",
    subtitle: "A pack of images, paid once. Ideal for occasional or unpredictable agent workloads.",
    model: "credits",
    defaultPerImage: 0.03,
    defaultUnits: 150,
    unitsLabel: "Images per pack",
  },
  {
    slot: "subscription",
    title: "Monthly Subscription",
    subtitle: "A recurring monthly plan. Ideal for agents and workflows that generate images regularly.",
    model: "subscription",
    defaultPerImage: 0.02,
    defaultUnits: 600,
    unitsLabel: "Images per month",
  },
  {
    slot: "usage",
    title: "Usage-Based Pricing",
    subtitle: "Pay according to actual consumption. Ideal for variable or high-volume workloads.",
    model: "usage",
    defaultPerImage: 0.025,
    defaultUnits: 100,
    unitsLabel: "Images per bundle",
  },
];

/** The pricing model a plan card sells. A live one-time pack stays one-time; a new pack is a credit pack. */
export function adminPlanModel(slot: string, current: Variant | null): Variant["pricing_model"] | null {
  const plan = ADMIN_PLANS.find((p) => p.slot === slot);
  if (!plan) return null;
  if (plan.slot === "per_image" && current?.pricing_model === "one_time") return "one_time";
  return plan.model;
}

/**
 * /admin: the owner's view of the pricing page. The same three plan cards, editable: pick the live plan,
 * set its price per image and pack size, publish. Open on purpose and kept out of search results.
 * A price published here is plain by default, or dynamic when the dynamic checkbox is ticked.
 */
export function renderAdminPage(params: {
  brandName: string;
  variant: Variant | null;
  dynamic: boolean;
  updatedBy: string | null;
  saved: boolean;
  error: string | null;
}): string {
  const v = params.variant;
  const sym = currencySymbol(v?.currency ?? "EUR");
  const liveSlot = v ? getActiveTierSlot(v.pricing_model) : "per_image";
  const livePerImage = v?.units_included ? v.price_cents / 100 / v.units_included : null;

  const cards = ADMIN_PLANS.map((plan) => {
    const isLive = plan.slot === liveSlot;
    const perImage = isLive && livePerImage !== null ? livePerImage : plan.defaultPerImage;
    const units = isLive && v?.units_included ? v.units_included : plan.defaultUnits;
    const total = perImage * units;
    return `
        <label class="tier-card admin-card${isLive ? " is-active" : ""}" data-slot="${plan.slot}">
          <div class="tier-head">
            <h3>${escapeHtml(plan.title)}</h3>
            <span class="tier-state${isLive ? " tier-state-active" : ""}">${isLive ? "Live now" : "Not live"}</span>
          </div>
          <p class="tier-desc">${escapeHtml(plan.subtitle)}</p>
          <div class="tier-pricing">
            <span class="admin-k">Price per image</span>
            <span class="admin-price">
              <span class="admin-sym">${escapeHtml(sym)}</span>
              <input name="price_per_image_${plan.slot}" type="number" step="0.001" min="0.001" value="${perImage.toFixed(3)}" aria-label="${escapeHtml(plan.title)} price per image" />
            </span>
            <span class="admin-k">${escapeHtml(plan.unitsLabel)}</span>
            <input class="admin-units" name="units_${plan.slot}" type="number" step="1" min="1" value="${units}" aria-label="${escapeHtml(plan.unitsLabel)}" />
            <p class="tier-meta mono num admin-total">${escapeHtml(sym)}${total.toFixed(2)} ${plan.slot === "subscription" ? "per month" : "per pack"}</p>
          </div>
          <span class="admin-pick">
            <input type="radio" name="plan" value="${plan.slot}"${isLive ? " checked" : ""} />
            <span>Make this the live plan</span>
          </span>
        </label>`;
  }).join("");

  const status = params.dynamic
    ? params.updatedBy === "admin"
      ? "Dynamic: set on this page."
      : "Dynamic: set automatically from the latest pricing run."
    : params.updatedBy === "admin"
      ? "Set by hand on this page."
      : `Last set by ${escapeHtml(params.updatedBy ?? "the default plan")}.`;

  const body = `
    <style>
      .admin-card { cursor: pointer; }
      .admin-k { display: block; font-family: var(--font-mono); font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-muted); margin: 0 0 6px; }
      .admin-price { display: flex; align-items: baseline; gap: 2px; margin-bottom: 12px; }
      .admin-sym { font-size: 1.6rem; font-weight: 700; }
      .admin-price input { width: 100%; min-width: 0; border: 0; border-bottom: 2px dashed var(--border); background: transparent; font: inherit; font-size: 2.1rem; font-weight: 700; letter-spacing: -0.03em; padding: 0 0 2px; color: var(--ink); }
      .admin-price input:focus { outline: none; border-bottom-color: var(--ink); }
      .admin-units { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; font: inherit; font-size: 15px; background: #fff; }
      .admin-total { margin-top: 10px; }
      .admin-pick { display: flex; align-items: center; gap: 8px; margin-top: auto; padding-top: 6px; font-size: 13.5px; font-weight: 600; }
      .admin-pick input { width: 16px; height: 16px; accent-color: var(--ink); }
      .admin-bar { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-top: 22px; padding: 16px 18px; border: 1px solid var(--border); border-radius: 14px; background: #fff; }
      .admin-bar p { margin: 0; font-size: 14px; color: var(--ink-secondary); }
      .admin-bar strong { color: var(--ink); }
      .admin-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
      .admin-check { display: inline-flex; align-items: center; gap: 8px; font-size: 13.5px; font-weight: 600; color: var(--ink); cursor: pointer; margin-right: 4px; }
      .admin-check input { width: 16px; height: 16px; accent-color: var(--ink); }
      .admin-note { margin-top: 14px; padding: 10px 14px; border-radius: 10px; font-size: 14px; }
      .admin-note.ok { background: #eaf7ef; color: #1d6b3d; }
      .admin-note.err { background: #fdecea; color: #a12a1e; }
    </style>
    <div class="hero-canvas">
      <div class="container">
        <section class="hero-top">
          <div class="hero-copy">
            <p class="eyebrow">Pricing · owner view</p>
            <h1>Set the prices on your pricing page.</h1>
            <p class="lead">
              These are the plans buyers see on <a href="/pricing">/pricing</a>. Pick the live plan, set its price per
              image, and publish. The pricing page changes right away.
            </p>
          </div>
        </section>
      </div>
    </div>

    <section class="pricing-band" aria-label="Edit pricing">
      <div class="container">
        <form method="POST" action="/admin" id="admin-form">
          <div class="pricing-grid">${cards}</div>
          <div class="admin-bar">
            <p>
              Live now:
              <strong>${livePerImage !== null ? `${escapeHtml(sym)}${livePerImage.toFixed(3)} per image` : "no plan yet"}</strong>
              ${v ? ` · ${escapeHtml(v.label)}` : ""}<br />${status}
            </p>
            <div class="admin-actions">
              <label class="admin-check">
                <input type="checkbox" name="dynamic" value="1"${params.dynamic ? " checked" : ""} />
                <span>Show as dynamic price</span>
              </label>
              <a href="/pricing" class="btn btn-outline">View pricing page ↗</a>
              <button type="submit" class="btn btn-primary">Publish price</button>
            </div>
          </div>
          ${params.saved ? '<div class="admin-note ok">Published. The pricing page now shows this price.</div>' : ""}
          ${params.error ? `<div class="admin-note err">${escapeHtml(params.error)}</div>` : ""}
        </form>
      </div>
    </section>

    <script>
      // Keep the selected card highlighted and each pack total in step with its inputs.
      (function () {
        var form = document.getElementById("admin-form");
        if (!form) return;
        var sym = ${JSON.stringify(sym)};
        function refresh() {
          form.querySelectorAll(".admin-card").forEach(function (card) {
            var radio = card.querySelector('input[type="radio"]');
            var price = parseFloat(card.querySelector('.admin-price input').value) || 0;
            var units = parseInt(card.querySelector('.admin-units').value, 10) || 0;
            var monthly = card.getAttribute("data-slot") === "subscription";
            card.classList.toggle("is-active", radio.checked);
            card.querySelector(".admin-total").textContent = sym + (price * units).toFixed(2) + (monthly ? " per month" : " per pack");
          });
        }
        form.addEventListener("input", refresh);
        form.addEventListener("change", refresh);
        form.querySelectorAll(".admin-card input:not([type=radio])").forEach(function (el) {
          el.addEventListener("focus", function () {
            var radio = el.closest(".admin-card").querySelector('input[type="radio"]');
            radio.checked = true;
            refresh();
          });
        });
      })();
    </script>`;

  return layout(params.brandName, "Pricing admin", "", "/pricing", body).replace(
    "<head>",
    '<head>\n  <meta name="robots" content="noindex, nofollow" />',
  );
}
