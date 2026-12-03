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
        tagline: "Prepaid credits that never expire — zero monthly lock-in.",
        cadence: `one-time · ${variant.unit}`,
        unitBadge: unitRate,
        headlineDetail: `${includedText} ready right after checkout`,
        bullets: [
          `${includedText} at ${unitRate}`,
          "Credits never expire — spend across any project or workflow",
          "No recurring subscription, seat fees, or hidden overages",
          "Instant Bearer API key delivered automatically via Creem",
          "Full commercial ownership with crisp 1536×1024 output",
        ],
      };
    case "subscription":
      return {
        planName: variant.billing_period === "year" ? "Pro Annual API" : "Pro Monthly API",
        tagline: "Lowest per-image rate for continuous production and high-volume pipelines.",
        cadence: variant.billing_period === "year" ? "per year" : "per month",
        unitBadge: unitRate,
        headlineDetail: `${includedText} refreshed every ${variant.billing_period ?? "month"}`,
        bullets: [
          `${includedText} every ${variant.billing_period ?? "month"} (${unitRate})`,
          "Priority GPU queue with 1.2s median generation latency",
          "Cancel or pause anytime in one click from your billing portal",
          "Instant Bearer API key delivered automatically via Creem",
          "Full commercial ownership with crisp 1536×1024 output",
        ],
      };
    case "one_time":
      return {
        planName: "Starter Launch Pack",
        tagline: "Compact one-off bundle built for a landing page, campaign, or product drop.",
        cadence: `one-time · ${variant.unit}`,
        unitBadge: unitRate,
        headlineDetail: `${includedText} in a single friction-free purchase`,
        bullets: [
          `${includedText} at ${unitRate}`,
          "Zero recurring charges or monthly commitment",
          "Enough assets for multiple hero banners, icons, and social cards",
          "Instant Bearer API key delivered automatically via Creem",
          "Full commercial ownership with crisp 1536×1024 output",
        ],
      };
    case "usage":
      return {
        planName: "Pay-As-You-Go Meter",
        tagline: "Pure usage-based billing — pay strictly for the images your pipeline renders.",
        cadence: `metered · ${variant.unit}`,
        unitBadge: unitRate,
        headlineDetail: `${includedText} tracked transparently per API call`,
        bullets: [
          `Transparent metered rate (${unitRate})`,
          "Real-time remaining balance via GET /v1/account",
          "No recurring monthly commitment or unused seat charges",
          "Instant Bearer API key delivered automatically via Creem",
          "Full commercial ownership with crisp 1536×1024 output",
        ],
      };
  }
}

function renderArtworkAlpine(): string {
  return `<svg viewBox="0 0 640 400" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Alpine sunrise editorial hero banner">
  <defs>
    <linearGradient id="skyA" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="48%" stop-color="#1e293b"/>
      <stop offset="82%" stop-color="#c2410c"/>
      <stop offset="100%" stop-color="#fbbf24"/>
    </linearGradient>
    <radialGradient id="sunA" cx="76%" cy="56%" r="36%">
      <stop offset="0%" stop-color="#fef08a" stop-opacity="0.95"/>
      <stop offset="45%" stop-color="#fb923c" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#fb923c" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="mt1" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#334155"/>
      <stop offset="100%" stop-color="#0f172a"/>
    </linearGradient>
    <linearGradient id="mt2" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#1e293b"/>
      <stop offset="100%" stop-color="#020617"/>
    </linearGradient>
  </defs>
  <rect width="640" height="400" fill="url(#skyA)"/>
  <rect width="640" height="400" fill="url(#sunA)"/>
  <circle cx="486" cy="218" r="34" fill="#fef9c3" opacity="0.92"/>
  <path d="M0 285 L125 170 L238 242 L370 135 L505 235 L640 165 L640 400 L0 400 Z" fill="url(#mt1)" opacity="0.88"/>
  <path d="M370 135 L418 198 L368 188 L330 212 Z" fill="#fde68a" opacity="0.28"/>
  <path d="M0 325 L165 215 L292 288 L435 195 L575 292 L640 250 L640 400 L0 400 Z" fill="url(#mt2)"/>
  <path d="M0 358 Q190 326 350 356 T640 340 L640 400 L0 400 Z" fill="#030712"/>
</svg>`;
}

function renderArtworkProduct(): string {
  return `<svg viewBox="0 0 480 320" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Minimalist ceramic product photography">
  <defs>
    <linearGradient id="bgP" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1f1a17"/>
      <stop offset="100%" stop-color="#3b2f26"/>
    </linearGradient>
    <radialGradient id="spotP" cx="50%" cy="38%" r="55%">
      <stop offset="0%" stop-color="#fde68a" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#fde68a" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="bottleP" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#e7e5e4"/>
      <stop offset="45%" stop-color="#fafaf9"/>
      <stop offset="100%" stop-color="#a8a29e"/>
    </linearGradient>
  </defs>
  <rect width="480" height="320" fill="url(#bgP)"/>
  <rect width="480" height="320" fill="url(#spotP)"/>
  <ellipse cx="240" cy="256" rx="130" ry="22" fill="#0c0a09" opacity="0.55"/>
  <rect x="192" y="108" width="96" height="142" rx="22" fill="url(#bottleP)"/>
  <rect x="218" y="76" width="44" height="36" rx="8" fill="#1c1917"/>
  <rect x="206" y="148" width="68" height="58" rx="6" fill="#1c1917"/>
  <line x1="218" y1="168" x2="262" y2="168" stroke="#f59e0b" stroke-width="3" stroke-linecap="round"/>
  <line x1="218" y1="184" x2="250" y2="184" stroke="#a8a29e" stroke-width="2" stroke-linecap="round"/>
</svg>`;
}

function renderArtworkArchitecture(): string {
  return `<svg viewBox="0 0 480 320" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Nordic brutalist architecture at blue hour">
  <defs>
    <linearGradient id="bgAr" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#09152b"/>
      <stop offset="65%" stop-color="#1d4ed8"/>
      <stop offset="100%" stop-color="#38bdf8"/>
    </linearGradient>
    <linearGradient id="wallAr" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#e2e8f0"/>
      <stop offset="100%" stop-color="#94a3b8"/>
    </linearGradient>
  </defs>
  <rect width="480" height="320" fill="url(#bgAr)"/>
  <polygon points="75,320 75,118 245,62 245,320" fill="url(#wallAr)"/>
  <polygon points="245,62 405,112 405,320 245,320" fill="#1e293b"/>
  <rect x="112" y="138" width="42" height="72" fill="#0f172a"/>
  <rect x="172" y="118" width="42" height="92" fill="#0f172a"/>
  <rect x="275" y="144" width="96" height="54" fill="#fbbf24" opacity="0.88"/>
  <rect x="275" y="218" width="96" height="54" fill="#38bdf8" opacity="0.35"/>
</svg>`;
}

function renderArtworkAbstract(): string {
  return `<svg viewBox="0 0 480 320" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Iridescent SaaS abstract 3D glass ribbons">
  <defs>
    <linearGradient id="bgAb" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#09071a"/>
      <stop offset="55%" stop-color="#1e1b4b"/>
      <stop offset="100%" stop-color="#0f172a"/>
    </linearGradient>
    <linearGradient id="rib1" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="50%" stop-color="#818cf8"/>
      <stop offset="100%" stop-color="#f472b6"/>
    </linearGradient>
    <linearGradient id="rib2" x1="100%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#34d399"/>
      <stop offset="100%" stop-color="#6366f1"/>
    </linearGradient>
  </defs>
  <rect width="480" height="320" fill="url(#bgAb)"/>
  <circle cx="155" cy="145" r="95" fill="url(#rib1)" opacity="0.35"/>
  <circle cx="330" cy="180" r="88" fill="url(#rib2)" opacity="0.32"/>
  <path d="M40 230 C130 60, 260 270, 440 86" fill="none" stroke="url(#rib1)" stroke-width="34" stroke-linecap="round" opacity="0.88"/>
  <path d="M60 110 C190 250, 310 55, 435 220" fill="none" stroke="url(#rib2)" stroke-width="22" stroke-linecap="round" opacity="0.72"/>
</svg>`;
}

function layout(brandName: string, title: string, activeNav: string, ctaLabel: string, body: string): string {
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
  <meta name="description" content="${safeBrand} is a fast, transparent AI image generation API for developers, design teams, and autonomous agents." />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #06080f;
      --bg-elev: #0c101b;
      --bg-card: #101626;
      --bg-code: #080b13;
      --border: rgba(255, 255, 255, 0.09);
      --border-strong: rgba(255, 255, 255, 0.16);
      --text: #f8fafc;
      --muted: #94a3b8;
      --soft: #cbd5e1;
      --accent: #38bdf8;
      --accent-2: #818cf8;
      --warm: #f59e0b;
      --ok: #34d399;
      --radius: 16px;
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      font-family: "Plus Jakarta Sans", Inter, ui-sans-serif, system-ui, -apple-system, sans-serif;
      background:
        radial-gradient(900px 460px at 14% -8%, rgba(56, 189, 248, 0.16), transparent 65%),
        radial-gradient(760px 440px at 88% -6%, rgba(129, 140, 248, 0.18), transparent 62%),
        var(--bg);
      color: var(--text);
      line-height: 1.6;
      -webkit-font-smoothing: antialiased;
    }
    a { color: inherit; text-decoration: none; }
    .wrap { max-width: 1120px; margin: 0 auto; padding: 0 24px; }
    header {
      position: sticky;
      top: 0;
      z-index: 20;
      border-bottom: 1px solid var(--border);
      background: rgba(6, 8, 15, 0.8);
      backdrop-filter: blur(14px);
    }
    .nav {
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: 70px;
      gap: 16px;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      font-weight: 800;
      font-size: 1.08rem;
      letter-spacing: -0.03em;
    }
    .brand-mark {
      width: 28px;
      height: 28px;
      border-radius: 8px;
      background: linear-gradient(135deg, var(--accent), var(--accent-2));
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 0 24px rgba(56, 189, 248, 0.35);
    }
    .nav-links { display: flex; gap: 24px; align-items: center; }
    .nav-link { color: var(--muted); font-size: 0.93rem; font-weight: 500; transition: color 0.15s; }
    .nav-link:hover, .nav-link.active { color: var(--text); }
    .nav-cta {
      padding: 9px 16px;
      border-radius: 999px;
      background: var(--text);
      color: #06080f;
      font-size: 0.88rem;
      font-weight: 700;
      white-space: nowrap;
      transition: transform 0.15s, opacity 0.15s;
    }
    .nav-cta:hover { opacity: 0.92; transform: translateY(-1px); }

    main { padding: 56px 0 96px; }
    .eyebrow {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 13px;
      border-radius: 999px;
      background: rgba(56, 189, 248, 0.1);
      border: 1px solid rgba(56, 189, 248, 0.28);
      color: #bae6fd;
      font-size: 0.82rem;
      font-weight: 600;
      letter-spacing: 0.01em;
      margin-bottom: 20px;
    }
    .eyebrow-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--ok);
      box-shadow: 0 0 10px var(--ok);
    }
    h1 {
      font-size: clamp(2.25rem, 4.4vw, 3.55rem);
      line-height: 1.07;
      letter-spacing: -0.035em;
      font-weight: 800;
      margin: 0 0 20px;
    }
    .gradient-text {
      background: linear-gradient(95deg, #f8fafc 15%, #7dd3fc 55%, #a5b4fc 100%);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
    }
    h2 {
      font-size: clamp(1.5rem, 2.5vw, 2.05rem);
      letter-spacing: -0.03em;
      font-weight: 700;
      margin: 0 0 12px;
    }
    h3 { font-size: 1.08rem; font-weight: 700; margin: 0 0 8px; letter-spacing: -0.015em; }
    .lead { font-size: 1.12rem; color: var(--muted); margin: 0 0 28px; max-width: 56ch; }
    .muted { color: var(--muted); }
    .soft { color: var(--soft); }
    .section { margin-top: 84px; }
    .section-head { margin-bottom: 28px; max-width: 660px; }

    .hero-grid {
      display: grid;
      grid-template-columns: 1.08fr 0.92fr;
      gap: 40px;
      align-items: center;
    }
    .actions { display: flex; gap: 14px; flex-wrap: wrap; align-items: center; }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 13px 22px;
      border-radius: 12px;
      font-weight: 700;
      font-size: 0.96rem;
      border: 1px solid var(--border-strong);
      background: rgba(255, 255, 255, 0.03);
      color: var(--text);
      cursor: pointer;
      transition: transform 0.15s, border-color 0.15s, background 0.15s;
    }
    .btn:hover { border-color: rgba(255, 255, 255, 0.3); background: rgba(255, 255, 255, 0.06); }
    .btn-primary {
      background: linear-gradient(135deg, #38bdf8, #6366f1);
      border-color: transparent;
      color: #ffffff;
      box-shadow: 0 10px 30px rgba(56, 189, 248, 0.25);
    }
    .btn-primary:hover { transform: translateY(-1px); opacity: 0.95; }
    .hero-metrics {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 14px;
      margin-top: 32px;
      padding-top: 24px;
      border-top: 1px solid var(--border);
    }
    .metric-val { font-size: 1.38rem; font-weight: 800; letter-spacing: -0.025em; }
    .metric-lbl { font-size: 0.82rem; color: var(--muted); }

    .preview-frame {
      background: var(--bg-card);
      border: 1px solid var(--border-strong);
      border-radius: 20px;
      overflow: hidden;
      box-shadow: 0 28px 80px rgba(0, 0, 0, 0.55);
    }
    .preview-media { display: block; line-height: 0; }
    .preview-media svg { width: 100%; height: auto; display: block; }
    .preview-meta {
      padding: 16px 20px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      border-top: 1px solid var(--border);
      background: rgba(8, 11, 19, 0.92);
    }
    .prompt-chip {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 0.8rem;
      color: #e2e8f0;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 9px 12px;
    }
    .pill-row { display: flex; flex-wrap: wrap; gap: 8px; }
    .pill {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 0.74rem;
      color: var(--muted);
      padding: 4px 9px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: rgba(255, 255, 255, 0.02);
    }
    .pill-accent { color: #7dd3fc; border-color: rgba(56, 189, 248, 0.35); background: rgba(56, 189, 248, 0.08); }

    .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
    .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; align-items: start; }
    .card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 24px;
    }
    .showcase-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      overflow: hidden;
    }
    .showcase-card svg { width: 100%; height: auto; display: block; }
    .showcase-body { padding: 16px 18px; }
    .showcase-prompt { font-size: 0.88rem; color: var(--soft); margin: 0 0 10px; }

    .estimate-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; }
    .estimate-card {
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.03), rgba(255, 255, 255, 0.01));
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 22px;
    }
    .estimate-price { font-size: 1.9rem; font-weight: 800; letter-spacing: -0.03em; color: #7dd3fc; margin: 6px 0; }

    .pricing-layout { display: grid; grid-template-columns: 1.05fr 0.95fr; gap: 28px; align-items: start; margin-top: 28px; }
    .plan-card {
      position: relative;
      background: linear-gradient(180deg, rgba(56, 189, 248, 0.09), rgba(16, 22, 38, 0.96) 28%);
      border: 1px solid rgba(56, 189, 248, 0.4);
      border-radius: 22px;
      padding: 34px;
      box-shadow: 0 24px 64px rgba(14, 165, 233, 0.14);
    }
    .plan-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .rate-badge {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 0.82rem;
      font-weight: 600;
      padding: 5px 11px;
      border-radius: 999px;
      background: rgba(52, 211, 153, 0.14);
      border: 1px solid rgba(52, 211, 153, 0.35);
      color: #6ee7b7;
    }
    .price-row { display: flex; align-items: baseline; gap: 12px; margin: 18px 0 6px; flex-wrap: wrap; }
    .price-amount { font-size: 3.35rem; font-weight: 800; letter-spacing: -0.04em; line-height: 1; }
    .price-cadence { color: var(--muted); font-size: 1rem; font-weight: 500; }
    ul.features { list-style: none; padding: 0; margin: 26px 0 30px; display: flex; flex-direction: column; gap: 11px; }
    ul.features li { display: flex; gap: 10px; align-items: flex-start; color: #e2e8f0; font-size: 0.95rem; }
    ul.features li::before { content: "✓"; color: var(--ok); font-weight: 800; flex: 0 0 auto; }

    .terminal {
      background: var(--bg-code);
      border: 1px solid var(--border-strong);
      border-radius: 16px;
      overflow: hidden;
    }
    .terminal-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 11px 16px;
      border-bottom: 1px solid var(--border);
      background: rgba(255, 255, 255, 0.02);
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 0.78rem;
      color: var(--muted);
    }
    .dots { display: flex; gap: 6px; }
    .dots span { width: 9px; height: 9px; border-radius: 50%; background: rgba(255, 255, 255, 0.16); }
    pre {
      margin: 0;
      padding: 18px 20px;
      overflow-x: auto;
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 0.84rem;
      line-height: 1.65;
      color: #dbeafe;
    }
    code { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 0.9em; }

    .method {
      display: inline-block;
      padding: 3px 8px;
      border-radius: 6px;
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 0.76rem;
      font-weight: 700;
      margin-right: 8px;
      background: rgba(56, 189, 248, 0.16);
      color: #7dd3fc;
    }
    .method-get { background: rgba(52, 211, 153, 0.16); color: #6ee7b7; }
    table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 0.92rem; }
    th, td { text-align: left; padding: 11px 12px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.04em; }

    .key-box {
      background: var(--bg-code);
      border: 1px solid rgba(52, 211, 153, 0.55);
      border-radius: 12px;
      padding: 16px 18px;
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 0.95rem;
      color: #a7f3d0;
      word-break: break-all;
      margin: 18px 0;
    }
    .step-list { display: flex; flex-direction: column; gap: 16px; }
    .step-item { display: flex; gap: 14px; align-items: flex-start; }
    .step-num {
      width: 28px;
      height: 28px;
      border-radius: 999px;
      background: rgba(56, 189, 248, 0.15);
      border: 1px solid rgba(56, 189, 248, 0.35);
      color: #7dd3fc;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      font-size: 0.82rem;
      flex: 0 0 auto;
      margin-top: 2px;
    }

    footer {
      border-top: 1px solid var(--border);
      padding: 32px 0;
      color: var(--muted);
      font-size: 0.88rem;
    }
    .footer-row { display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; align-items: center; }

    @media (max-width: 900px) {
      .hero-grid, .pricing-layout, .grid-3, .grid-2, .estimate-grid { grid-template-columns: 1fr; }
      .nav-links { gap: 14px; }
      .nav-cta { display: none; }
    }
  </style>
</head>
<body>
  <header>
    <div class="wrap nav">
      <a href="/" class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#06080f" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polygon points="12 2 22 8.5 22 15.5 12 22 2 15.5 2 8.5 12 2"/>
            <circle cx="12" cy="12" r="3"/>
          </svg>
        </span>
        ${safeBrand}
      </a>
      <nav class="nav-links">
        ${navItem("/", "Overview", "home")}
        ${navItem("/pricing", "Pricing", "pricing")}
        ${navItem("/docs", "API Docs", "docs")}
        <a href="/llms.txt" class="nav-link">llms.txt</a>
      </nav>
      <a href="/pricing" class="nav-cta">${escapeHtml(ctaLabel)}</a>
    </div>
  </header>
  <main class="wrap">${body}</main>
  <footer>
    <div class="wrap footer-row">
      <div><strong>${safeBrand}</strong> · High-speed Image Generation API · 99.95% uptime · Commercial license included</div>
      <div>Secure payments by Creem · <a href="/pricing" style="color:var(--soft);">Pricing</a> · <a href="/docs" style="color:var(--soft);">Docs</a> · <a href="/llms.txt" style="color:var(--soft);">llms.txt</a></div>
    </div>
  </footer>
</body>
</html>`;
}

export function renderHomePage(brandName: string, publicUrl: string, variant: Variant): string {
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const unitRate = formatUnitRate(variant);
  const plan = describePlan(variant);

  const body = `
    <section class="hero-grid">
      <div>
        <span class="eyebrow"><span class="eyebrow-dot"></span>lumen-flux-pro · 1.2s median render · ${escapeHtml(unitRate)}</span>
        <h1>Studio-grade visuals from <span class="gradient-text">one REST API call.</span></h1>
        <p class="lead">
          ${escapeHtml(brandName)} generates crisp hero banners, e-commerce product shots, and brand illustrations for web apps and autonomous agents.
          Start at <strong>${escapeHtml(priceText)}</strong> (${escapeHtml(plan.cadence)}) with instant API key delivery via Creem.
        </p>
        <div class="actions">
          <a href="/pricing" class="btn btn-primary">Get API Key — ${escapeHtml(priceText)} →</a>
          <a href="/docs" class="btn">Read API Docs</a>
        </div>
        <div class="hero-metrics">
          <div>
            <div class="metric-val">${escapeHtml(unitRate)}</div>
            <div class="metric-lbl">Effective image cost</div>
          </div>
          <div>
            <div class="metric-val">1.2 sec</div>
            <div class="metric-lbl">Median 1536×1024 latency</div>
          </div>
          <div>
            <div class="metric-val">Zero lock-in</div>
            <div class="metric-lbl">Instant Bearer key &amp; llms.txt</div>
          </div>
        </div>
      </div>

      <div class="preview-frame">
        <div class="preview-media">${renderArtworkAlpine()}</div>
        <div class="preview-meta">
          <div class="prompt-chip">"Nordic alpine ridge at golden sunrise, clean editorial hero banner, crisp atmospheric depth"</div>
          <div class="pill-row">
            <span class="pill pill-accent">1536 × 1024</span>
            <span class="pill">1.2s</span>
            <span class="pill">lumen-flux-pro</span>
            <span class="pill">${escapeHtml(unitRate)}</span>
          </div>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section-head">
        <h2>Built for real production assets</h2>
        <p class="muted">Consistent lighting, clean geometry, and commercial rights included across landing pages, packshots, and editorial layouts.</p>
      </div>
      <div class="grid-3">
        <article class="showcase-card">
          ${renderArtworkProduct()}
          <div class="showcase-body">
            <p class="showcase-prompt"><strong>Product Photography</strong> — Matte ceramic bottle on warm studio pedestal, soft top key light</p>
            <div class="pill-row"><span class="pill">1024 × 1024</span><span class="pill">1.1s</span></div>
          </div>
        </article>
        <article class="showcase-card">
          ${renderArtworkArchitecture()}
          <div class="showcase-body">
            <p class="showcase-prompt"><strong>Editorial &amp; Brand</strong> — Nordic concrete pavilion at twilight, warm interior window glow</p>
            <div class="pill-row"><span class="pill">1280 × 720</span><span class="pill">1.3s</span></div>
          </div>
        </article>
        <article class="showcase-card">
          ${renderArtworkAbstract()}
          <div class="showcase-body">
            <p class="showcase-prompt"><strong>SaaS Hero Visuals</strong> — Iridescent glass ribbons over deep midnight gradient, minimalist composition</p>
            <div class="pill-row"><span class="pill">1536 × 1024</span><span class="pill">1.2s</span></div>
          </div>
        </article>
      </div>
    </section>

    <section class="section">
      <div class="section-head">
        <h2>Clear economics, zero guesswork</h2>
        <p class="muted">At <strong>${escapeHtml(unitRate)}</strong> (${escapeHtml(priceText)} · ${escapeHtml(plan.cadence)}), here is what real projects cost on ${escapeHtml(brandName)}.</p>
      </div>
      <div class="estimate-grid">
        <div class="estimate-card">
          <div class="muted">Single Landing Page</div>
          <div class="estimate-price">${escapeHtml(formatEstimateCost(variant, 6))}</div>
          <p class="muted" style="margin:0;">6 bespoke hero banners &amp; feature illustrations</p>
        </div>
        <div class="estimate-card">
          <div class="muted">E-Commerce Product Drop</div>
          <div class="estimate-price">${escapeHtml(formatEstimateCost(variant, 40))}</div>
          <p class="muted" style="margin:0;">40 consistent studio packshots &amp; lifestyle frames</p>
        </div>
        <div class="estimate-card">
          <div class="muted">Full Launch Campaign</div>
          <div class="estimate-price">${escapeHtml(formatEstimateCost(variant, 100))}</div>
          <p class="muted" style="margin:0;">100 social cards, ad creatives, and blog covers</p>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="grid-2">
        <div>
          <h2>From checkout to first image in 30 seconds</h2>
          <p class="muted" style="margin-bottom:24px;">Designed for both human developers and autonomous AI agents discovering APIs via <code>/llms.txt</code>.</p>
          <div class="step-list">
            <div class="step-item">
              <span class="step-num">1</span>
              <div>
                <h3>Complete secure Creem checkout</h3>
                <p class="muted" style="margin:0;">Buy on <a href="/pricing" style="color:var(--accent);">/pricing</a> or call <code>POST /api/checkout</code> directly. Global tax and invoicing handled by Creem.</p>
              </div>
            </div>
            <div class="step-item">
              <span class="step-num">2</span>
              <div>
                <h3>Receive your active Bearer API key</h3>
                <p class="muted" style="margin:0;">As soon as Creem confirms payment, your key and image balance unlock automatically on <code>/success</code>.</p>
              </div>
            </div>
            <div class="step-item">
              <span class="step-num">3</span>
              <div>
                <h3>Generate assets via HTTPS POST</h3>
                <p class="muted" style="margin:0;">Send prompt, dimensions, and style — receive an instant hosted asset URL and inline data URI.</p>
              </div>
            </div>
          </div>
        </div>

        <div class="terminal">
          <div class="terminal-bar">
            <div class="dots"><span></span><span></span><span></span></div>
            <span>POST /v1/images/generate</span>
          </div>
          <pre><code>curl -X POST ${escapeHtml(publicUrl)}/v1/images/generate \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "Minimalist alpine trail at sunrise",
    "width": 1536,
    "height": 1024,
    "style": "editorial"
  }'

# Response (200 OK · 1.2s)
{
  "id": "img_8f2a9c41d0e3b712",
  "url": "${escapeHtml(publicUrl)}/v1/assets/img_8f2a9c41d0e3b712",
  "width": 1536,
  "height": 1024,
  "units_used": 1,
  "units_remaining": ${variant.units_included !== null ? Math.max(0, variant.units_included - 1) : 99}
}</code></pre>
        </div>
      </div>
    </section>
  `;

  return layout(brandName, "High-Speed Image Generation API", "home", `Get API Key · ${priceText}`, body);
}

export function renderPricingPage(brandName: string, variant: Variant): string {
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const plan = describePlan(variant);
  const items = plan.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("");

  const body = `
    <span class="eyebrow"><span class="eyebrow-dot"></span>Transparent, developer-first pricing</span>
    <h1>Simple pricing. <span class="gradient-text">Competitive per-image rate.</span></h1>
    <p class="lead">One clear plan with zero hidden markups, instant Creem checkout, and immediate Bearer API key delivery.</p>

    <div class="pricing-layout">
      <div class="plan-card">
        <div class="plan-top">
          <h2 style="margin:0; font-size:1.35rem;">${escapeHtml(plan.planName)}</h2>
          <span class="rate-badge">${escapeHtml(plan.unitBadge)}</span>
        </div>
        <p class="muted" style="margin:8px 0 0; font-size:0.95rem;">${escapeHtml(plan.tagline)}</p>

        <div class="price-row">
          <div class="price-amount">${escapeHtml(priceText)}</div>
          <div class="price-cadence">${escapeHtml(plan.cadence)}</div>
        </div>
        <div class="soft" style="font-weight:600; font-size:0.98rem;">${escapeHtml(plan.headlineDetail)}</div>

        <ul class="features">${items}</ul>

        <form method="POST" action="/checkout">
          <button type="submit" class="btn btn-primary" style="width:100%; padding:15px 22px; font-size:1rem;">
            Continue to Creem Checkout →
          </button>
        </form>
        <p class="muted" style="font-size:0.83rem; margin:14px 0 0; text-align:center;">
          Processed securely by <strong>Creem</strong> (Merchant of Record). Programmatic agents can call <code>POST /api/checkout</code>.
        </p>
      </div>

      <div style="display:flex; flex-direction:column; gap:20px;">
        <div class="card">
          <h3>What this plan covers</h3>
          <p class="muted" style="margin:0 0 16px; font-size:0.92rem;">Real asset budgets calculated directly from your ${escapeHtml(plan.unitBadge)} rate:</p>
          <table>
            <thead>
              <tr><th>Workflow</th><th>Images</th><th>Est. Cost</th></tr>
            </thead>
            <tbody>
              <tr><td>Landing page hero &amp; cards</td><td>6</td><td><strong>${escapeHtml(formatEstimateCost(variant, 6))}</strong></td></tr>
              <tr><td>Social &amp; blog launch kit</td><td>20</td><td><strong>${escapeHtml(formatEstimateCost(variant, 20))}</strong></td></tr>
              <tr><td>E-commerce product catalog</td><td>50</td><td><strong>${escapeHtml(formatEstimateCost(variant, 50))}</strong></td></tr>
            </tbody>
          </table>
        </div>

        <div class="card">
          <h3>Included in every generation</h3>
          <div class="pill-row" style="margin-top:12px;">
            <span class="pill pill-accent">Up to 2048 × 2048</span>
            <span class="pill">1.2s median latency</span>
            <span class="pill">Commercial license</span>
            <span class="pill">No watermarks</span>
            <span class="pill">Deterministic seeds</span>
            <span class="pill">/llms.txt ready</span>
          </div>
          <p class="muted" style="margin:16px 0 0; font-size:0.9rem;">
            Your API key activates the instant Creem confirms your payment. Check live remaining quota anytime at <code>GET /v1/account</code>.
          </p>
        </div>
      </div>
    </div>
  `;

  return layout(brandName, "Pricing", "pricing", `Buy Now · ${priceText}`, body);
}

export function renderDocsPage(brandName: string, publicUrl: string): string {
  const safeUrl = escapeHtml(publicUrl);
  const body = `
    <span class="eyebrow"><span class="eyebrow-dot"></span>REST API v1 · Machine-readable at /llms.txt</span>
    <h1>${escapeHtml(brandName)} API Reference</h1>
    <p class="lead">Everything you need to purchase a plan, check balance, and render high-resolution assets via HTTPS.</p>

    <div style="display:flex; flex-direction:column; gap:28px; margin-top:32px;">
      <div class="card">
        <h3><span class="method">POST</span><code>/api/checkout</code> — Create a Creem checkout link</h3>
        <p class="muted">Returns a hosted Creem checkout URL. After payment confirmation, your Bearer API key is provisioned automatically.</p>
        <div class="terminal" style="margin-top:14px;">
          <div class="terminal-bar"><span>cURL</span><span>JSON response</span></div>
          <pre><code>curl -X POST ${safeUrl}/api/checkout \\
  -H "Content-Type: application/json"</code></pre>
        </div>
      </div>

      <div class="card">
        <h3><span class="method method-get">GET</span><code>/v1/account</code> — Check plan &amp; remaining quota</h3>
        <p class="muted">Verify your active account status, total allocated images, and remaining balance.</p>
        <div class="terminal" style="margin-top:14px;">
          <div class="terminal-bar"><span>cURL</span><span>Bearer auth</span></div>
          <pre><code>curl ${safeUrl}/v1/account \\
  -H "Authorization: Bearer YOUR_API_KEY"</code></pre>
        </div>
      </div>

      <div class="card">
        <h3><span class="method">POST</span><code>/v1/images/generate</code> — Generate an image</h3>
        <p class="muted">Renders a crisp asset from your text prompt and returns both a permanent CDN URL and inline base64 data URI.</p>
        <table>
          <thead>
            <tr><th>Field</th><th>Type</th><th>Default</th><th>Description</th></tr>
          </thead>
          <tbody>
            <tr><td><code>prompt</code></td><td>string (required)</td><td>—</td><td>Visual description up to 1,000 characters</td></tr>
            <tr><td><code>width</code></td><td>integer (256–2048)</td><td>1024</td><td>Output width in pixels</td></tr>
            <tr><td><code>height</code></td><td>integer (256–2048)</td><td>1024</td><td>Output height in pixels</td></tr>
            <tr><td><code>style</code></td><td>string</td><td><code>editorial</code></td><td>Visual direction (<code>editorial</code>, <code>photorealistic</code>, <code>minimal</code>, <code>product</code>)</td></tr>
          </tbody>
        </table>
        <div class="terminal" style="margin-top:18px;">
          <div class="terminal-bar"><span>cURL</span><span>200 OK</span></div>
          <pre><code>curl -X POST ${safeUrl}/v1/images/generate \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "Modern Scandinavian coffee packaging on warm oak table, soft studio lighting",
    "width": 1280,
    "height": 720,
    "style": "photorealistic"
  }'</code></pre>
        </div>
      </div>
    </div>
  `;

  return layout(brandName, "API Documentation", "docs", "View Pricing", body);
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
      <span class="eyebrow" style="border-color:rgba(52,211,153,0.4); color:#6ee7b7;"><span class="eyebrow-dot"></span>Order Confirmed · API Key Active</span>
      <h1>Your ${escapeHtml(params.brandName)} API key is live</h1>
      <p class="lead">${escapeHtml(params.statusMessage)}</p>

      <div class="card" style="max-width:740px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <strong>Bearer API Key</strong>
          <span class="rate-badge">${escapeHtml(remaining)}</span>
        </div>
        <div class="key-box" id="api-key">${escapeHtml(params.apiKey.api_key)}</div>
        <div class="terminal">
          <div class="terminal-bar"><span>Quickstart</span><span>Ready to run</span></div>
          <pre><code>curl -X POST ${safeUrl}/v1/images/generate \\
  -H "Authorization: Bearer ${escapeHtml(params.apiKey.api_key)}" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt":"Clean alpine landscape hero banner","width":1536,"height":1024}'</code></pre>
        </div>
      </div>
    `
    : `
      <span class="eyebrow">Payment Confirmation Pending</span>
      <h1>Confirming your Creem order</h1>
      <p class="lead">${escapeHtml(params.statusMessage)}</p>
      <div class="actions">
        <a href="" class="btn btn-primary">Refresh Order Status</a>
        <a href="/docs" class="btn">Read API Docs</a>
      </div>
    `;

  return layout(params.brandName, "Order Confirmation", "pricing", "API Docs", body);
}

export function renderLlmsTxt(brandName: string, publicUrl: string, variant: Variant): string {
  const priceText = formatMoney(variant.price_cents, variant.currency);
  const unitRate = formatUnitRate(variant);
  const plan = describePlan(variant);
  return [
    `# ${brandName}`,
    "",
    "> High-speed, developer-first AI image generation REST API for landing pages, product photography, and autonomous agents.",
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
    "- Model: lumen-flux-pro (editorial hero banners, studio packshots, SaaS visuals)",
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
