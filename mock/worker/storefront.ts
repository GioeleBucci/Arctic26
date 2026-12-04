import { ACTIVE_PRODUCT, formatUnits, type ProductProfile, type Variant } from "@arctic/contracts";
import type { ApiKeyRow } from "./db.ts";
import {
  escapeHtml,
  formatMoney,
  type LayoutMeta,
  layout,
  renderDocsPage,
  renderHomePage,
  renderLlmsTxt,
  renderPricingPage,
  renderSuccessPage,
} from "./pages.ts";

export interface SuccessPageParams {
  brandName: string;
  publicUrl: string;
  apiKey: ApiKeyRow | null;
  statusMessage: string;
}

/** The buyer-facing pages. LumenFrame has hand-built pages; any other profile gets the generic set. */
export interface Storefront {
  /** `dynamic` is true when the price on screen was set from a Calibre run. */
  home(brandName: string, publicUrl: string, variant: Variant, dynamic?: boolean): string;
  pricing(brandName: string, variant: Variant, dynamic?: boolean): string;
  docs(brandName: string, publicUrl: string): string;
  llms(brandName: string, publicUrl: string, variant: Variant): string;
  success(params: SuccessPageParams): string;
  /** Hint in `GET /api/orders/:id` once paid. */
  nextStep(publicUrl: string): string;
  /** Field in `GET /api/orders/:id` that carries the units on the key. */
  includedField: string;
}

const LUMENFRAME_STOREFRONT: Storefront = {
  home: renderHomePage,
  pricing: renderPricingPage,
  docs: renderDocsPage,
  llms: renderLlmsTxt,
  success: renderSuccessPage,
  nextStep: (publicUrl) => `Call POST ${publicUrl}/v1/images/generate with Authorization: Bearer <api_key>.`,
  includedField: "images_included",
};

interface OfferSummary {
  planName: string;
  cadence: string;
  included: string;
  rate: string | null;
}

function summarizeOffer(variant: Variant, profile: ProductProfile): OfferSummary {
  const unit = profile.product.unit;
  const included = variant.units_included !== null ? formatUnits(variant.units_included, unit) : variant.unit;
  const rate =
    variant.units_included && variant.units_included > 0
      ? `${formatMoney(Math.round(variant.price_cents / variant.units_included), variant.currency)} per ${unit.singular}`
      : null;
  switch (variant.pricing_model) {
    case "credits":
      return { planName: "Credit Pack", cadence: "one payment, use any time", included, rate };
    case "one_time":
      return { planName: "One-time Pack", cadence: "one payment", included, rate };
    case "subscription":
      return {
        planName: variant.billing_period === "year" ? "Annual Plan" : "Monthly Plan",
        cadence: variant.billing_period === "year" ? "per year" : "per month",
        included:
          variant.units_included !== null ? `${included} per ${variant.billing_period ?? "month"}` : included,
        rate,
      };
    case "usage":
      return { planName: "Pay as you go", cadence: `billed per ${variant.unit}`, included, rate };
  }
}

function costForUnits(variant: Variant, units: number): string {
  if (!variant.units_included || variant.units_included <= 0)
    return formatMoney(variant.price_cents, variant.currency);
  if (variant.pricing_model === "usage") {
    return formatMoney(
      Math.max(1, Math.round((variant.price_cents * units) / variant.units_included)),
      variant.currency,
    );
  }
  const packs = Math.max(1, Math.ceil(units / variant.units_included));
  return formatMoney(packs * variant.price_cents, variant.currency);
}

function meta(profile: ProductProfile, brandName: string): LayoutMeta {
  return {
    description: `${brandName}: ${profile.product.summary}`,
    footer: `${profile.product.category_label} · Checkout by Creem`,
    cta: "See pricing",
  };
}

function planCard(variant: Variant, profile: ProductProfile): string {
  const offer = summarizeOffer(variant, profile);
  return `
    <div class="plan-detail-box">
      <p class="eyebrow">Current plan</p>
      <h2>${escapeHtml(offer.planName)}</h2>
      <div class="tier-pricing">
        <div class="tier-price-row">
          <span class="tier-price tier-price-pack num">${escapeHtml(formatMoney(variant.price_cents, variant.currency))}</span>
          <span class="tier-cadence">${escapeHtml(offer.cadence)}</span>
        </div>
        <p class="tier-meta mono num">${escapeHtml(offer.included)}${offer.rate ? ` · ${escapeHtml(offer.rate)}` : ""}</p>
      </div>
      <ul class="tier-list" style="margin-bottom:22px;">
        <li>${escapeHtml(profile.storefront.delivery)}</li>
        <li>Instant access once Creem confirms payment</li>
        <li>No account and no signup form needed</li>
      </ul>
      <form method="POST" action="/checkout">
        <button type="submit" class="btn btn-primary btn-block">Continue to Creem checkout →</button>
      </form>
      <p class="fine-print">
        Merchant of Record: <strong>Creem</strong> (tax and receipts handled automatically).
        Agent-ready checkout: one <code>POST /api/checkout</code> call returns a Creem checkout link. Steps in <a href="/llms.txt">/llms.txt</a>.
      </p>
    </div>`;
}

function useCaseTable(variant: Variant, profile: ProductProfile): string {
  const rows = profile.storefront.use_cases
    .map(
      (u) => `
        <tr>
          <td>${escapeHtml(u.title)}</td>
          <td class="right mono num">${u.units}</td>
          <td class="right mono num"><strong>${escapeHtml(costForUnits(variant, u.units))}</strong></td>
        </tr>`,
    )
    .join("");
  return `
    <table style="margin-bottom:36px;">
      <thead>
        <tr><th>Job</th><th class="right">${escapeHtml(capitalize(profile.product.unit.plural))}</th><th class="right">Cost</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function faqList(profile: ProductProfile): string {
  const items = [
    {
      question: "When do I get access?",
      answer: `Immediately. As soon as Creem confirms payment, your access key appears on /success. ${profile.storefront.delivery}`,
    },
    ...profile.storefront.faq,
  ];
  return `<div class="plain-list">${items
    .map(
      (f) => `<div class="plain-row"><h3>${escapeHtml(f.question)}</h3><p>${escapeHtml(f.answer)}</p></div>`,
    )
    .join("")}</div>`;
}

export function createGenericStorefront(profile: ProductProfile): Storefront {
  return {
    home(brandName, publicUrl, variant) {
      const features = profile.storefront.features
        .map(
          (f, i) => `
            <div class="workflow-item">
              <div class="workflow-num">${String(i + 1).padStart(2, "0")}</div>
              <h3>${escapeHtml(f.title)}</h3>
              <p>${escapeHtml(f.body)}</p>
            </div>`,
        )
        .join("");
      const body = `
        <div class="hero-canvas">
          <div class="container">
            <section class="hero-top">
              <div class="hero-copy">
                <p class="eyebrow">${escapeHtml(profile.product.category_label)}</p>
                <h1>${escapeHtml(profile.storefront.headline)}</h1>
                <p class="lead">${escapeHtml(profile.storefront.subheadline)}</p>
              </div>
              <div class="hero-actions">
                <a href="#pricing-models" class="btn btn-primary">See pricing</a>
                <a href="/llms.txt" class="text-link">Buy from an agent →</a>
              </div>
            </section>
          </div>
        </div>

        <div class="page-body" id="pricing-models">
          <div class="container">
            <section class="section">
              <div class="two-col">
                ${planCard(variant, profile)}
                <div>
                  <h3 style="margin-bottom:14px;">What typical jobs cost</h3>
                  ${useCaseTable(variant, profile)}
                </div>
              </div>
            </section>

            <section class="section">
              <p class="eyebrow">Why ${escapeHtml(brandName)}</p>
              <h2>${escapeHtml(profile.product.summary)}</h2>
              <div class="workflow-row">${features}</div>
            </section>

            <section class="section">
              <p class="eyebrow">Agent-ready checkout</p>
              <h2>Buy with one HTTP call.</h2>
              <div class="code-block">
                <div class="code-label"><span>POST /api/checkout</span><span>JSON</span></div>
                <pre><code>curl -X POST ${escapeHtml(publicUrl)}/api/checkout \\
  -H "Content-Type: application/json" \\
  -d '{"customer_email":"you@company.example"}'</code></pre>
              </div>
            </section>
          </div>
        </div>`;
      return layout(
        brandName,
        profile.product.category_label,
        "home",
        "#pricing-models",
        body,
        meta(profile, brandName),
      );
    },

    pricing(brandName, variant) {
      const body = `
        <div class="hero-canvas">
          <div class="container">
            <section class="hero-top">
              <div class="hero-copy">
                <p class="eyebrow">Pricing</p>
                <h1>One clear price.</h1>
                <p class="lead">Check out through Creem and get access at once.</p>
              </div>
            </section>
          </div>
        </div>
        <div class="page-body" style="padding-top:0;" id="pricing-models">
          <div class="container">
            <section class="section">
              <div class="two-col">
                ${planCard(variant, profile)}
                <div>
                  <h3 style="margin-bottom:14px;">Estimated costs</h3>
                  ${useCaseTable(variant, profile)}
                  ${faqList(profile)}
                </div>
              </div>
            </section>
          </div>
        </div>`;
      return layout(brandName, "Pricing", "pricing", "#pricing-models", body, meta(profile, brandName));
    },

    docs(brandName, publicUrl) {
      const safeUrl = escapeHtml(publicUrl);
      const body = `
        <div class="page-body">
          <div class="container" style="max-width:860px;">
            <p class="eyebrow">Docs</p>
            <h1>Buy ${escapeHtml(brandName)} from code.</h1>
            <p class="lead" style="margin-bottom:28px;">${escapeHtml(profile.product.summary)}</p>
            <h2>1. Request a checkout</h2>
            <div class="code-block">
              <div class="code-label"><span>POST /api/checkout</span><span>JSON</span></div>
              <pre><code>curl -X POST ${safeUrl}/api/checkout \\
  -H "Content-Type: application/json" \\
  -d '{"customer_email":"you@company.example"}'</code></pre>
            </div>
            <p>The reply is <code>{ checkout_id, checkout_url, order_id, order_status_url }</code>.</p>
            <h2>2. Pay</h2>
            <p>Open <code>checkout_url</code> and pay on Creem's hosted checkout page.</p>
            <h2>3. Get access</h2>
            <p><code>GET order_status_url</code> until <code>status</code> is <code>"paid"</code>. The reply includes your access key.</p>
            <p>${escapeHtml(profile.storefront.delivery)}</p>
            <h2>Check your balance</h2>
            <p><code>GET ${safeUrl}/v1/account</code> with <code>Authorization: Bearer &lt;key&gt;</code> returns the ${escapeHtml(profile.product.unit.plural)} left on your plan.</p>
          </div>
        </div>`;
      return layout(brandName, "Docs", "docs", "/pricing", body, meta(profile, brandName));
    },

    llms(brandName, publicUrl, variant) {
      const offer = summarizeOffer(variant, profile);
      return [
        `# ${brandName}`,
        "",
        `> ${profile.product.summary}`,
        "",
        "## Current Plan & Pricing",
        `- Plan: ${offer.planName}`,
        `- Price: ${formatMoney(variant.price_cents, variant.currency)} (${offer.cadence})`,
        `- Included: ${offer.included}`,
        ...(offer.rate ? [`- Effective Rate: ${offer.rate}`] : []),
        ...profile.storefront.use_cases.map(
          (u) =>
            `- Example Cost (${u.title}, ${formatUnits(u.units, profile.product.unit)}): ${costForUnits(variant, u.units)}`,
        ),
        `- Pricing Page: ${publicUrl}/pricing`,
        "",
        "## Agent-Ready Checkout (Creem)",
        "Buy with HTTP calls. No account, no signup form, no CAPTCHA. Creem is the Merchant of Record.",
        `1. POST ${publicUrl}/api/checkout with JSON {"customer_email": "<your work email>"} (body optional).`,
        "   Reply: { checkout_id, checkout_url, order_id, order_status_url }",
        "2. Open checkout_url and pay with your card on Creem's hosted checkout page.",
        '3. GET order_status_url until status is "paid". The reply includes api_key.',
        `4. ${profile.storefront.delivery}`,
        "",
        "## What you get",
        ...profile.storefront.features.map((f) => `- ${f.title}: ${f.body}`),
        "",
      ].join("\n");
    },

    success(params) {
      const unit = profile.product.unit;
      const remaining =
        params.apiKey && params.apiKey.units_total !== null
          ? `${params.apiKey.units_total - params.apiKey.units_used} of ${formatUnits(params.apiKey.units_total, unit)} left`
          : "Pay as you go active";
      const body = params.apiKey
        ? `
          <div class="page-body">
            <div class="container" style="max-width:780px;">
              <p class="eyebrow">Order confirmed</p>
              <h1>Your ${escapeHtml(params.brandName)} access is ready.</h1>
              <p class="lead" style="margin-bottom:28px;">${escapeHtml(params.statusMessage)}</p>
              <div class="tier-head" style="margin-bottom:4px;">
                <strong>Access key</strong>
                <span class="tier-state tier-state-active mono num">${escapeHtml(remaining)}</span>
              </div>
              <div class="key-box" id="api-key">${escapeHtml(params.apiKey.api_key)}</div>
              <p>${escapeHtml(profile.storefront.delivery)}</p>
            </div>
          </div>`
        : `
          <div class="page-body">
            <div class="container" style="max-width:780px;">
              <p class="eyebrow">Payment confirmation pending</p>
              <h1>Confirming your Creem order.</h1>
              <p class="lead" style="margin-bottom:24px;">${escapeHtml(params.statusMessage)}</p>
              <div class="hero-actions">
                <a href="" class="btn btn-primary">Refresh order status</a>
              </div>
            </div>
          </div>`;
      return layout(
        params.brandName,
        "Order Confirmation",
        "pricing",
        "/pricing",
        body,
        meta(profile, params.brandName),
      );
    },

    nextStep: () => profile.storefront.delivery,
    includedField: "units_included",
  };
}

export function storefrontFor(profile: ProductProfile = ACTIVE_PRODUCT): Storefront {
  return profile.storefront.template === "lumenframe"
    ? LUMENFRAME_STOREFRONT
    : createGenericStorefront(profile);
}
