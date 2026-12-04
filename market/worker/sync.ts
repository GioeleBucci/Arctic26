import {
  ACTIVE_PRODUCT,
  type Competitor,
  MarketRecord,
  type MarketRecordKind,
  type MarketSource,
} from "@arctic/contracts";
import { ACTIVE_MARKET } from "@arctic/contracts/market-profile";
import {
  deleteTriggerFallbackRecords,
  makeContractId,
  normalizeIsoTimestamp,
  updateDemoCompetitorState,
  upsertCompetitor,
  upsertMarketRecord,
} from "./db.ts";
import {
  CONTROLLED_DEMO_COMPETITOR_ID,
  DEFAULT_DEMO_COMPETITOR_STATE,
  SEED_COMPETITORS,
} from "./fixtures.ts";
import { type KeenableClient, type KeenableFetchPageResult, PRICING_EXTRACTION_SCHEMA } from "./keenable.ts";

export interface SyncMarketOptions {
  includeTimeMachine?: boolean;
  includeSelect?: boolean;
  includeSearch?: boolean;
  nowIso?: string;
}

export interface SyncMarketSummary {
  competitors_synced: number;
  records_written: number;
  by_source: Partial<Record<MarketSource, number>>;
  time_machine: {
    attempted: boolean;
    enabled: boolean;
    reason?: string;
    request_id?: string | null;
    records_written: number;
  };
  select: {
    attempted: boolean;
    supported: boolean;
    records_written: number;
  };
  errors: string[];
}

interface ParsedPlan {
  name: string;
  price_cents: number;
  unit: string;
  units_included?: number;
  billing_period?: "month" | "year";
}

const UNIT = ACTIVE_PRODUCT.product.unit;
const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "150 images", "300 generations", or the active profile's own unit, such as "600 audio minutes". */
const BUNDLE_RE = new RegExp(
  `(\\d+)\\s*(?:images?|generations?|outputs?|${escapeRe(UNIT.plural)}|${escapeRe(UNIT.singular)})`,
  "i",
);

function normalizeExtractedPlan(name: string, priceCents: number, rawUnit: string): ParsedPlan | null {
  if (!Number.isInteger(priceCents) || priceCents <= 0) {
    return null;
  }
  const u = rawUnit.trim().toLowerCase();
  const bundleMatch = BUNDLE_RE.exec(u);
  if (bundleMatch?.[1]) {
    const count = Number(bundleMatch[1]);
    if (count > 1) {
      return {
        name,
        price_cents: priceCents,
        unit: `${count} ${UNIT.plural}`,
        units_included: count,
      };
    }
  }
  if (/\bmonth|\bmo\b|monthly/.test(u)) {
    return {
      name,
      price_cents: priceCents,
      unit: "month",
      billing_period: "month",
    };
  }
  if (/\byear|\byr\b|annual/.test(u)) {
    return {
      name,
      price_cents: priceCents,
      unit: "year",
      billing_period: "year",
    };
  }
  if (/megapixel|\bmp\b/.test(u) && priceCents <= 50) {
    return { name, price_cents: priceCents, unit: "megapixel" };
  }
  if (/image|img|generation|output|unit/.test(u) && priceCents <= 50) {
    return { name, price_cents: priceCents, unit: "image" };
  }
  // High-price plan without explicit unit is a monthly subscription, never a single-image fee.
  if (priceCents >= 500) {
    return {
      name,
      price_cents: priceCents,
      unit: "month",
      billing_period: "month",
    };
  }
  return { name, price_cents: priceCents, unit: u || "image" };
}

function hashToken(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h2 >>> 0).toString(36) + (h1 >>> 0).toString(36)).replace(/[^a-z0-9]/gi, "");
}

/** Converts major currency units (e.g. 0.04 or 12.5) or regex-extracted dollar/euro text to integer cents. */
export function toIntegerCents(amountMajor: number): number {
  return Math.max(0, Math.round(amountMajor * 100));
}

export function extractPricesFromMarkdown(text: string): {
  currency: string;
  plans: ParsedPlan[];
} {
  const plans: ParsedPlan[] = [];
  const currency = /€|\bEUR\b/i.test(text) && !/\$|\bUSD\b/i.test(text) ? "EUR" : "USD";
  const regex =
    /(?:(\$|€|USD\s*|EUR\s*)(\d+(?:\.\d{1,4})?)|(\d+(?:\.\d{1,4})?)\s*(USD|EUR))\s*(?:\/|per\s+)?(image|megapixel|mp|month|mo|100 images|1k images)?/gi;

  let match = regex.exec(text);
  while (match !== null && plans.length < 6) {
    const numStr = match[2] ?? match[3];
    const unitRaw = (match[5] ?? "image").trim().toLowerCase();
    const numVal = Number(numStr);
    if (!Number.isNaN(numVal) && numVal > 0 && numVal <= 10000) {
      const cents = toIntegerCents(numVal);
      const normalized = normalizeExtractedPlan(`Extracted ${unitRaw} rate`, cents, unitRaw);
      if (
        normalized &&
        !plans.some((p) => p.price_cents === normalized.price_cents && p.unit === normalized.unit)
      ) {
        plans.push(normalized);
      }
    }
    match = regex.exec(text);
  }

  // Prefer per-image / credit-pack rates ahead of monthly subscriptions so dashboard `plans[0]` stays accurate.
  plans.sort((a, b) => Number(Boolean(a.billing_period)) - Number(Boolean(b.billing_period)));
  return { currency, plans };
}

function buildFetchPricingRecord(params: {
  competitor: Competitor;
  page: KeenableFetchPageResult;
  capturedAt: string;
  observedAtOverride?: string;
  source: "keenable_fetch" | "keenable_time_machine";
}): MarketRecord | null {
  const { competitor, page, capturedAt, source } = params;
  if (page.error || (page.status && page.status !== "ok")) {
    return null;
  }

  const structured = page.structured;
  let currency = "USD";
  const plans: ParsedPlan[] = [];
  let headlineSummary = "";

  if (structured && typeof structured === "object") {
    if (typeof structured.currency === "string" && /^[A-Za-z]{3}$/.test(structured.currency.trim())) {
      currency = structured.currency.trim().toUpperCase();
    }
    if (typeof structured.headline_summary === "string") {
      headlineSummary = structured.headline_summary.trim();
    }
    if (Array.isArray(structured.plans)) {
      for (const item of structured.plans) {
        if (typeof item === "object" && item !== null) {
          const rec = item as Record<string, unknown>;
          const name = typeof rec.name === "string" ? rec.name.trim() : "Plan";
          const unit = typeof rec.unit === "string" ? rec.unit.trim() : "image";
          const amount = typeof rec.price_amount === "number" ? rec.price_amount : null;
          if (amount !== null && Number.isFinite(amount) && amount > 0) {
            const normalized = normalizeExtractedPlan(name, toIntegerCents(amount), unit);
            if (normalized) {
              plans.push(normalized);
            }
          }
        }
      }
      plans.sort((a, b) => Number(Boolean(a.billing_period)) - Number(Boolean(b.billing_period)));
    }
  }

  const contentText = (page.content ?? "").trim();
  if (plans.length === 0 && contentText.length > 0) {
    const fallbackExtracted = extractPricesFromMarkdown(contentText);
    currency = fallbackExtracted.currency;
    plans.push(...fallbackExtracted.plans);
  }

  if (plans.length === 0 && contentText.length === 0 && headlineSummary.length === 0) {
    return null;
  }

  const observedAt = normalizeIsoTimestamp(
    params.observedAtOverride ?? page.acquired_at ?? page.published_at ?? capturedAt,
    capturedAt,
  );
  const leadPlan = plans[0];
  const title = leadPlan
    ? `${competitor.name}: ${leadPlan.name} at ${(leadPlan.price_cents / 100).toFixed(2)} ${currency} per ${leadPlan.unit}`
    : `${competitor.name} API pricing snapshot`;
  const summary =
    headlineSummary ||
    contentText.replace(/\s+/g, " ").slice(0, 220) ||
    `Captured ${plans.length} plan entries from ${page.url}.`;

  const idSuffix = `${competitor.id.replace("cmp_", "")}${source === "keenable_time_machine" ? "tm" : "live"}${hashToken(`${page.url}:${observedAt.slice(0, 10)}`)}`;

  return MarketRecord.parse({
    id: makeContractId("mkt", idSuffix),
    competitor_id: competitor.id,
    observed_at: observedAt,
    captured_at: capturedAt,
    kind: plans.length > 0 ? "price" : "plan",
    title: title.slice(0, 140),
    summary: summary.slice(0, 320),
    // Store under `live_plans` so dashboard map coordinates stay locked to calibrated stage curves.
    data: {
      currency,
      live_plans: plans,
      page_title: page.title ?? null,
    },
    source,
    source_url: page.url,
  });
}

function inferQualitativeKind(title: string, snippet: string): MarketRecordKind {
  const combined = `${title} ${snippet}`.toLowerCase();
  if (/\boutage\b|\bincident\b|\bdowntime\b/.test(combined)) return "outage";
  if (/\bprice\b|\bpricing\b|\bdiscount\b|\bcheaper\b|\bcents\b/.test(combined)) return "promotion";
  if (/\bv3\b|\b1\.1\b|\b2\.0\b|\bmodel\b|\bweights\b|\bflux\b/.test(combined)) return "model_release";
  if (/\blaunch\b|\bannounc\b|\brelease\b|\bintroduc\b/.test(combined)) return "launch";
  return "news";
}

function matchCompetitorFromText(
  competitors: Competitor[],
  url: string,
  title: string,
  snippet: string,
): Competitor | null {
  const haystack = `${url} ${title} ${snippet}`.toLowerCase();
  for (const comp of competitors) {
    if (comp.id === CONTROLLED_DEMO_COMPETITOR_ID) continue;
    const host = new URL(comp.homepage).hostname.replace(/^www\./, "").toLowerCase();
    const shortName = comp.name.toLowerCase();
    if (haystack.includes(host) || haystack.includes(shortName)) {
      return comp;
    }
  }
  return null;
}

/**
 * Runs the Keenable market ingestion pipeline (Fetch current pricing, Search qualitative events,
 * optional SELECT structured extraction, and optional Time Machine historical snapshots).
 */
export async function syncMarketHistory(
  db: D1Database,
  keenable: KeenableClient,
  options: SyncMarketOptions = {},
): Promise<SyncMarketSummary> {
  const capturedAt = options.nowIso ?? new Date().toISOString();
  const bySource: Partial<Record<MarketSource, number>> = {};
  const errors: string[] = [];
  let recordsWritten = 0;

  const bumpSource = (source: MarketSource) => {
    bySource[source] = (bySource[source] ?? 0) + 1;
    recordsWritten += 1;
  };

  for (const comp of SEED_COMPETITORS) {
    await upsertCompetitor(db, comp);
  }
  await deleteTriggerFallbackRecords(db);
  await updateDemoCompetitorState(db, {
    ...DEFAULT_DEMO_COMPETITOR_STATE,
    updated_at: capturedAt,
  });

  const realCompetitors = SEED_COMPETITORS.filter((c) => c.id !== CONTROLLED_DEMO_COMPETITOR_ID);
  const pricingTargets = realCompetitors.filter(
    (c): c is Competitor & { pricing_url: string } => typeof c.pricing_url === "string",
  );

  // 1. Live pricing extraction via Keenable Fetch (schema when keyed, prompt/markdown fallback keyless).
  try {
    const pages = await keenable.fetchPages({
      urls: pricingTargets.map((c) => c.pricing_url),
      schema: keenable.hasApiKey ? PRICING_EXTRACTION_SCHEMA : undefined,
      prompt: keenable.hasApiKey ? undefined : ACTIVE_MARKET.pricing_prompt,
      maxChars: 15000,
      maxAgeHours: 24,
    });

    for (let i = 0; i < pages.length; i += 1) {
      const page = pages[i];
      const comp = pricingTargets[i];
      if (!page || !comp) continue;
      const record = buildFetchPricingRecord({
        competitor: comp,
        page,
        capturedAt,
        source: "keenable_fetch",
      });
      if (record) {
        await upsertMarketRecord(db, record);
        bumpSource("keenable_fetch");
      }
    }
  } catch (err) {
    errors.push(`fetch_pricing: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. Qualitative competitor history (launches, new models, pricing news) via Keenable Search.
  if (options.includeSearch !== false) {
    for (const query of ACTIVE_MARKET.search_queries) {
      try {
        const searchRes = await keenable.search({
          query,
          maxResults: 5,
          snippetMaxLength: 320,
        });
        for (const item of searchRes.results) {
          if (!item.url || !item.title) continue;
          const matched = matchCompetitorFromText(realCompetitors, item.url, item.title, item.snippet ?? "");
          if (!matched) continue;
          const observedAt = normalizeIsoTimestamp(item.published_at ?? item.acquired_at, capturedAt);
          const kind = inferQualitativeKind(item.title, item.snippet ?? "");
          const record = MarketRecord.parse({
            id: makeContractId("mkt", `srch${hashToken(item.url)}`),
            competitor_id: matched.id,
            observed_at: observedAt,
            captured_at: capturedAt,
            kind,
            title: item.title.slice(0, 140),
            summary: (item.snippet ?? item.title).replace(/\s+/g, " ").trim().slice(0, 320),
            data: {
              query,
              published_at: item.published_at ?? null,
            },
            source: "keenable_search",
            source_url: item.url,
          });
          await upsertMarketRecord(db, record);
          bumpSource("keenable_search");
        }
      } catch (err) {
        errors.push(`search(${query.slice(0, 24)}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // 3. Keenable Time Machine (`as_of`) for past months (October & November 2026).
  const tmStatus: SyncMarketSummary["time_machine"] = {
    attempted: false,
    enabled: false,
    records_written: 0,
  };

  if (options.includeTimeMachine !== false) {
    tmStatus.attempted = true;
    const pastSnapshots = ["2026-10-15T00:00:00Z", "2026-11-15T00:00:00Z"];
    for (const asOf of pastSnapshots) {
      try {
        const tmRes = await keenable.timeMachineFetch({
          urls: pricingTargets.slice(0, 5).map((c) => c.pricing_url),
          asOf,
          maxChars: 12000,
        });
        tmStatus.request_id = tmRes.requestId;
        if (!tmRes.enabled) {
          tmStatus.enabled = false;
          tmStatus.reason = tmRes.reason;
          break;
        }
        tmStatus.enabled = true;
        const results = tmRes.data?.results ?? [];
        for (let i = 0; i < results.length; i += 1) {
          const page = results[i];
          const comp = pricingTargets[i];
          if (!page || !comp) continue;
          const record = buildFetchPricingRecord({
            competitor: comp,
            page,
            capturedAt,
            observedAtOverride: page.acquired_at ?? asOf,
            source: "keenable_time_machine",
          });
          if (record) {
            await upsertMarketRecord(db, record);
            bumpSource("keenable_time_machine");
            tmStatus.records_written += 1;
          }
        }
      } catch (err) {
        errors.push(`time_machine(${asOf}): ${err instanceof Error ? err.message : String(err)}`);
        break;
      }
    }
  }

  // 4. Optional Keenable SELECT table extraction over MCP when keyed.
  const selectStatus: SyncMarketSummary["select"] = {
    attempted: false,
    supported: false,
    records_written: 0,
  };

  if (options.includeSelect && keenable.hasApiKey) {
    selectStatus.attempted = true;
    const sql = `SELECT url, title, SEM_EXTRACT(content, 'per-image API price in USD or EUR, e.g. 0.04 USD') AS api_price
FROM WEB_SEARCH('AI image generation API pricing per image fal replicate recraft ideogram')
LIMIT 6`;
    const selectRes = await keenable.selectTable(sql);
    selectStatus.supported = selectRes.supported;
    if (selectRes.supported && selectRes.text) {
      const extracted = extractPricesFromMarkdown(selectRes.text);
      if (extracted.plans.length > 0 && realCompetitors[0]) {
        const selectRecord = MarketRecord.parse({
          id: makeContractId("mkt", `sel${hashToken(capturedAt.slice(0, 13))}`),
          competitor_id: realCompetitors[0].id,
          observed_at: capturedAt,
          captured_at: capturedAt,
          kind: "price",
          title: "Keenable SELECT cross-vendor image API pricing table",
          summary: `Extracted ${extracted.plans.length} structured API price points across live search results.`,
          data: {
            currency: extracted.currency,
            live_plans: extracted.plans,
          },
          source: "keenable_select",
          source_url: realCompetitors[0].pricing_url,
        });
        await upsertMarketRecord(db, selectRecord);
        bumpSource("keenable_select");
        selectStatus.records_written += 1;
      }
    }
  }

  return {
    competitors_synced: SEED_COMPETITORS.length,
    records_written: recordsWritten,
    by_source: bySource,
    time_machine: tmStatus,
    select: selectStatus,
    errors,
  };
}
