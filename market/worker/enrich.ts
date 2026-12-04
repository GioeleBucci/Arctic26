import { AgentRun, Competitor, MarketRecord } from "@arctic/contracts";
import {
  listCompetitors,
  listMarketRecords,
  makeContractId,
  normalizeIsoTimestamp,
  upsertCompetitor,
  upsertMarketRecord,
} from "./db.ts";
import { CONTROLLED_DEMO_COMPETITOR_ID } from "./fixtures.ts";
import { type KeenableClient, PRICING_EXTRACTION_SCHEMA } from "./keenable.ts";
import { extractPricesFromMarkdown, toIntegerCents } from "./sync.ts";

const DEFAULT_TARGET_TOKENS = ["lumenframe", "generative.derewah.workers.dev", "target (fixture)", "target"];

export interface EnrichFromRunsRequest {
  runs: AgentRun[];
  target_names?: string[];
  max_new_vendors?: number;
  include_time_machine?: boolean;
}

export interface VendorInsight {
  vendor_name: string;
  competitor: Competitor | null;
  discovered_now: boolean;
  chosen_count: number;
  seen_count: number;
  share_of_runs_pct: number;
  latest_pricing: {
    currency: string;
    plan_name: string;
    price_cents: number;
    unit: string;
    source: MarketRecord["source"];
    observed_at: string;
    source_url: string | null;
  } | null;
  recent_events: Array<{
    id: string;
    kind: MarketRecord["kind"];
    title: string;
    observed_at: string;
    source: MarketRecord["source"];
    source_url: string | null;
  }>;
  agent_reasons: string[];
  explanation: string;
}

export interface EnrichFromRunsResponse {
  ok: boolean;
  experiment_ids: string[];
  summary: {
    total_runs: number;
    bought_target: number;
    bought_competitor: number;
    built_it_myself: number;
    gave_up: number;
    target_share_pct: number;
    unique_competitors_seen: number;
    new_competitors_discovered: number;
    new_records_written: number;
  };
  insights: VendorInsight[];
  errors: string[];
}

interface VendorTally {
  displayName: string;
  normalizedKey: string;
  chosenCount: number;
  seenCount: number;
  reasons: string[];
}

function normalizeVendorKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\.(com|ai|io|dev|co|ml|org|net)(\/.*)?$/, "")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function isTargetVendor(rawName: string, extraTargets: string[]): boolean {
  const lower = rawName.trim().toLowerCase();
  const norm = normalizeVendorKey(rawName);
  if (!lower || !norm) return true;
  const targets = [...DEFAULT_TARGET_TOKENS, ...extraTargets.map((t) => t.toLowerCase())];
  return targets.some((t) => {
    const tNorm = normalizeVendorKey(t);
    return lower.includes(t) || (tNorm.length > 0 && norm === tNorm);
  });
}

function findMatchingCompetitor(competitors: Competitor[], vendorName: string): Competitor | null {
  const targetKey = normalizeVendorKey(vendorName);
  if (!targetKey) return null;

  for (const comp of competitors) {
    if (comp.id === CONTROLLED_DEMO_COMPETITOR_ID) continue;
    const nameKey = normalizeVendorKey(comp.name);
    const idKey = comp.id.replace(/^cmp_/, "").toLowerCase();
    let hostKey = "";
    try {
      hostKey = normalizeVendorKey(new URL(comp.homepage).hostname);
    } catch {
      hostKey = "";
    }
    if (
      targetKey === nameKey ||
      targetKey === idKey ||
      (hostKey && targetKey === hostKey) ||
      (nameKey.length >= 4 && targetKey.includes(nameKey)) ||
      (targetKey.length >= 4 && nameKey.includes(targetKey))
    ) {
      return comp;
    }
  }
  return null;
}

function extractLeadPlanFromRecord(record: MarketRecord): VendorInsight["latest_pricing"] {
  const rawPlans = Array.isArray(record.data.plans)
    ? record.data.plans
    : Array.isArray(record.data.live_plans)
      ? record.data.live_plans
      : null;
  if (!rawPlans || rawPlans.length === 0) {
    return null;
  }
  const first = rawPlans[0] as Record<string, unknown> | undefined;
  if (!first || typeof first.price_cents !== "number" || !Number.isFinite(first.price_cents)) {
    return null;
  }
  const currency = typeof record.data.currency === "string" ? record.data.currency : "USD";
  return {
    currency,
    plan_name: typeof first.name === "string" ? first.name : "API Plan",
    price_cents: Math.round(first.price_cents),
    unit: typeof first.unit === "string" ? first.unit : "image",
    source: record.source,
    observed_at: record.observed_at,
    source_url: record.source_url,
  };
}

function pickPricingAndHomepageUrls(
  searchResults: Array<{ url: string; title: string; snippet?: string }>,
): { homepage: string; pricingUrl: string } | null {
  const valid = searchResults.filter((r) => /^https?:\/\//i.test(r.url));
  if (valid.length === 0) return null;

  const pricingCandidate = valid.find((r) => /pricing|plans|billing|credits|api/i.test(r.url)) ?? valid[0];
  if (!pricingCandidate) return null;

  try {
    const parsed = new URL(pricingCandidate.url);
    return {
      homepage: `${parsed.protocol}//${parsed.host}`,
      pricingUrl: pricingCandidate.url,
    };
  } catch {
    return null;
  }
}

/**
 * Post-simulation feedback engine (`POST /api/enrich-from-runs`):
 * 1. Tallies which real competitors buyer agents saw and chose (strictly AFTER the blind swarm run).
 * 2. Uses Keenable Search + Fetch (+ Time Machine when keyed) to profile any newly discovered rival
 *    and persist validated `Competitor` + `MarketRecord` rows in D1.
 * 3. Returns a causal attribution report tying agent choices & quotes to live Keenable market facts.
 */
export async function enrichMarketFromAgentRuns(params: {
  db: D1Database;
  keenable: KeenableClient;
  request: EnrichFromRunsRequest;
  nowIso?: string;
}): Promise<EnrichFromRunsResponse> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const runs = AgentRun.array().parse(params.request.runs);
  const extraTargets = params.request.target_names ?? [];
  const maxNewVendors = Math.max(0, Math.min(8, params.request.max_new_vendors ?? 4));
  const errors: string[] = [];

  const experimentIds = Array.from(new Set(runs.map((r) => r.experiment_id)));
  let boughtTarget = 0;
  let boughtCompetitor = 0;
  let builtItMyself = 0;
  let gaveUp = 0;

  const tallyMap = new Map<string, VendorTally>();

  const getOrCreateTally = (rawName: string): VendorTally => {
    const key = normalizeVendorKey(rawName);
    const existing = tallyMap.get(key);
    if (existing) return existing;
    const created: VendorTally = {
      displayName: rawName.trim(),
      normalizedKey: key,
      chosenCount: 0,
      seenCount: 0,
      reasons: [],
    };
    tallyMap.set(key, created);
    return created;
  };

  for (const run of runs) {
    if (run.outcome === "bought_target") boughtTarget += 1;
    else if (run.outcome === "bought_competitor") boughtCompetitor += 1;
    else if (run.outcome === "built_it_myself") builtItMyself += 1;
    else if (run.outcome === "gave_up") gaveUp += 1;

    const seenInRun = new Set<string>();
    for (const v of run.vendors_seen) {
      if (isTargetVendor(v, extraTargets)) continue;
      const key = normalizeVendorKey(v);
      if (!key || seenInRun.has(key)) continue;
      seenInRun.add(key);
      getOrCreateTally(v).seenCount += 1;
    }

    if (
      run.outcome === "bought_competitor" &&
      run.chosen_vendor &&
      !isTargetVendor(run.chosen_vendor, extraTargets)
    ) {
      const tally = getOrCreateTally(run.chosen_vendor);
      tally.chosenCount += 1;
      if (!seenInRun.has(tally.normalizedKey)) {
        tally.seenCount += 1;
      }
      const trimmedReason = run.reason.trim();
      if (trimmedReason && tally.reasons.length < 3 && !tally.reasons.includes(trimmedReason)) {
        tally.reasons.push(trimmedReason);
      }
    }
  }

  const { competitors: initialCompetitors } = await listCompetitors(params.db);
  const competitors = [...initialCompetitors];
  const { records: existingRecords } = await listMarketRecords(params.db);
  const allRecords = [...existingRecords];

  // Prioritize vendors that actually won agent purchases, then most frequently seen.
  const sortedTallies = Array.from(tallyMap.values()).sort(
    (a, b) => b.chosenCount - a.chosenCount || b.seenCount - a.seenCount,
  );

  let newCompetitorsDiscovered = 0;
  let newRecordsWritten = 0;
  const newlyDiscoveredIds = new Set<string>();

  for (const tally of sortedTallies) {
    let matched = findMatchingCompetitor(competitors, tally.displayName);

    // Discover and persist brand-new competitors surfaced by the buyer swarm via Keenable Search + Fetch.
    if (!matched && newCompetitorsDiscovered < maxNewVendors) {
      try {
        const searchRes = await params.keenable.search({
          query: `${tally.displayName} AI image generation API pricing`,
          maxResults: 4,
          snippetMaxLength: 280,
        });
        const urls = pickPricingAndHomepageUrls(searchRes.results);
        if (urls) {
          const newComp = Competitor.parse({
            id: makeContractId("cmp", tally.normalizedKey || tally.displayName),
            name: tally.displayName,
            homepage: urls.homepage,
            pricing_url: urls.pricingUrl,
            category: "image_generation",
          });
          await upsertCompetitor(params.db, newComp);
          competitors.push(newComp);
          matched = newComp;
          newCompetitorsDiscovered += 1;
          newlyDiscoveredIds.add(newComp.id);

          // Fetch live pricing page via Keenable Fetch.
          const fetched = await params.keenable.fetchPages({
            urls: [urls.pricingUrl],
            schema: params.keenable.hasApiKey ? PRICING_EXTRACTION_SCHEMA : undefined,
            prompt: params.keenable.hasApiKey
              ? undefined
              : "Extract the developer API pricing plans for image generation with numeric USD or EUR price and unit (per image, megapixel, or month).",
            maxChars: 12000,
            maxAgeHours: 24,
          });
          const page = fetched[0];
          if (page && !page.error) {
            const plans: Array<{ name: string; price_cents: number; unit: string }> = [];
            let currency = "USD";
            let headline = "";

            if (page.structured && typeof page.structured === "object") {
              const s = page.structured;
              if (typeof s.currency === "string" && /^[A-Za-z]{3}$/.test(s.currency)) {
                currency = s.currency.toUpperCase();
              }
              if (typeof s.headline_summary === "string") {
                headline = s.headline_summary.trim();
              }
              if (Array.isArray(s.plans)) {
                for (const item of s.plans) {
                  if (typeof item === "object" && item !== null) {
                    const rec = item as Record<string, unknown>;
                    const amt = typeof rec.price_amount === "number" ? rec.price_amount : null;
                    if (amt !== null && Number.isFinite(amt) && amt > 0) {
                      plans.push({
                        name: typeof rec.name === "string" ? rec.name.trim() : "API Plan",
                        price_cents: toIntegerCents(amt),
                        unit: typeof rec.unit === "string" ? rec.unit.trim() : "image",
                      });
                    }
                  }
                }
              }
            }

            if (plans.length === 0 && page.content) {
              const md = extractPricesFromMarkdown(page.content);
              currency = md.currency;
              plans.push(...md.plans);
            }

            const lead = plans[0];
            const fetchRecord = MarketRecord.parse({
              id: makeContractId("mkt", `swarm${newComp.id.replace("cmp_", "")}${nowIso.slice(0, 10)}`),
              competitor_id: newComp.id,
              observed_at: normalizeIsoTimestamp(page.acquired_at ?? page.published_at, nowIso),
              captured_at: nowIso,
              kind: plans.length > 0 ? "price" : "plan",
              title: lead
                ? `${newComp.name}: ${lead.name} at ${(lead.price_cents / 100).toFixed(2)} ${currency} per ${lead.unit}`
                : `${newComp.name} API pricing discovered via swarm`,
              summary: (
                headline ||
                page.content?.replace(/\s+/g, " ").slice(0, 220) ||
                `Discovered from buyer agent runs (${tally.chosenCount} chosen, ${tally.seenCount} seen).`
              ).slice(0, 320),
              data: {
                currency,
                plans,
                discovered_by_swarm: true,
                chosen_count: tally.chosenCount,
                seen_count: tally.seenCount,
              },
              source: "keenable_fetch",
              source_url: page.url,
            });
            await upsertMarketRecord(params.db, fetchRecord);
            allRecords.unshift(fetchRecord);
            newRecordsWritten += 1;
          }

          // Optional Time Machine check for newly discovered competitor when keyed.
          if (params.request.include_time_machine !== false && params.keenable.hasApiKey) {
            const tmRes = await params.keenable.timeMachineFetch({
              urls: [urls.pricingUrl],
              asOf: "2026-11-15T00:00:00Z",
              maxChars: 8000,
            });
            const tmPage = tmRes.enabled ? tmRes.data?.results?.[0] : undefined;
            if (tmPage && tmPage.status === "ok" && tmPage.content) {
              const md = extractPricesFromMarkdown(tmPage.content);
              const tmRecord = MarketRecord.parse({
                id: makeContractId("mkt", `swarmtm${newComp.id.replace("cmp_", "")}`),
                competitor_id: newComp.id,
                observed_at: normalizeIsoTimestamp(tmPage.acquired_at ?? "2026-11-15T00:00:00Z", nowIso),
                captured_at: nowIso,
                kind: md.plans.length > 0 ? "price" : "plan",
                title: `${newComp.name} historical November pricing snapshot`,
                summary: tmPage.content.replace(/\s+/g, " ").slice(0, 220),
                data: {
                  currency: md.currency,
                  live_plans: md.plans,
                  discovered_by_swarm: true,
                },
                source: "keenable_time_machine",
                source_url: tmPage.url,
              });
              await upsertMarketRecord(params.db, tmRecord);
              allRecords.unshift(tmRecord);
              newRecordsWritten += 1;
            }
          }
        }
      } catch (err) {
        errors.push(`discover(${tally.displayName}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // Build causal attribution insights for every competitor seen/chosen by the swarm.
  const totalRuns = runs.length;
  const insights: VendorInsight[] = sortedTallies.map((tally) => {
    const comp = findMatchingCompetitor(competitors, tally.displayName);
    const compRecords = comp
      ? allRecords
          .filter((r) => r.competitor_id === comp.id)
          .sort((a, b) => Date.parse(b.observed_at) - Date.parse(a.observed_at))
      : [];

    // Prefer live Keenable pricing over fixture when both exist.
    const livePriceRec = compRecords.find(
      (r) => r.source.startsWith("keenable_") && extractLeadPlanFromRecord(r) !== null,
    );
    const anyPriceRec = compRecords.find((r) => extractLeadPlanFromRecord(r) !== null);
    const latestPricing = livePriceRec
      ? extractLeadPlanFromRecord(livePriceRec)
      : anyPriceRec
        ? extractLeadPlanFromRecord(anyPriceRec)
        : null;

    const recentEvents = compRecords.slice(0, 3).map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      observed_at: r.observed_at,
      source: r.source,
      source_url: r.source_url,
    }));

    const sharePct = totalRuns > 0 ? Math.round((tally.chosenCount / totalRuns) * 100) : 0;
    const priceClause = latestPricing
      ? `Keenable (${latestPricing.source}) records ${latestPricing.plan_name} at ${(latestPricing.price_cents / 100).toFixed(2)} ${latestPricing.currency}/${latestPricing.unit}.`
      : "No structured pricing extracted yet.";
    const explanation =
      tally.chosenCount > 0
        ? `${tally.chosenCount} of ${totalRuns} buyer agents (${sharePct}%) chose ${comp?.name ?? tally.displayName}. ${priceClause}`
        : `Compared by ${tally.seenCount} buyer agent(s) without winning a purchase. ${priceClause}`;

    return {
      vendor_name: comp?.name ?? tally.displayName,
      competitor: comp,
      discovered_now: comp ? newlyDiscoveredIds.has(comp.id) : false,
      chosen_count: tally.chosenCount,
      seen_count: tally.seenCount,
      share_of_runs_pct: sharePct,
      latest_pricing: latestPricing,
      recent_events: recentEvents,
      agent_reasons: tally.reasons,
      explanation,
    };
  });

  return {
    ok: true,
    experiment_ids: experimentIds,
    summary: {
      total_runs: totalRuns,
      bought_target: boughtTarget,
      bought_competitor: boughtCompetitor,
      built_it_myself: builtItMyself,
      gave_up: gaveUp,
      target_share_pct: totalRuns > 0 ? Math.round((boughtTarget / totalRuns) * 100) : 0,
      unique_competitors_seen: sortedTallies.length,
      new_competitors_discovered: newCompetitorsDiscovered,
      new_records_written: newRecordsWritten,
    },
    insights,
    errors,
  };
}
