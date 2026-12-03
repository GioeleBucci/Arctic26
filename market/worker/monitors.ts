import { MarketRecord } from "@arctic/contracts";
import {
  deleteTriggerFallbackRecords,
  getDemoCompetitorState,
  getMonitorById,
  getWebhookEvent,
  listCompetitors,
  listMonitors,
  makeContractId,
  normalizeIsoTimestamp,
  type StoredMonitor,
  saveWebhookEvent,
  toPublicMonitorView,
  updateDemoCompetitorState,
  upsertCompetitor,
  upsertMarketRecord,
  upsertMonitor,
} from "./db.ts";
import {
  CONTROLLED_DEMO_COMPETITOR_ID,
  DEFAULT_DEMO_COMPETITOR_STATE,
  type DemoCompetitorState,
  SEED_COMPETITORS,
} from "./fixtures.ts";
import {
  KeenableApiError,
  type KeenableClient,
  type KeenableWebhookEvent,
  parseKeenableWebhookEvent,
  verifyKeenableWebhookSignature,
} from "./keenable.ts";
import { extractPricesFromMarkdown, toIntegerCents } from "./sync.ts";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Renders the public controlled competitor pricing page (`/demo-competitor/pricing`).
 * Explicitly discloses that Shadow Market controls this page for live Keenable Page Monitor testing.
 */
export function renderControlledCompetitorHtml(state: DemoCompetitorState, isPricingPage: boolean): string {
  const majorPrice = (state.price_cents / 100).toFixed(2);
  const perImageCents =
    state.units_included > 0 ? state.price_cents / state.units_included : state.price_cents;
  const perImageMajor = (perImageCents / 100).toFixed(3);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(state.competitor_name)} — ${isPricingPage ? "API Pricing" : "Developer Image API"}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 720px; margin: 3rem auto; padding: 0 1.25rem; color: #111827; line-height: 1.55; }
    .notice { background: #fef3c7; border: 1px solid #f59e0b; border-radius: 8px; padding: 0.75rem 1rem; font-size: 0.9rem; margin-bottom: 1.75rem; }
    .card { border: 1px solid #e5e7eb; border-radius: 12px; padding: 1.5rem; margin-top: 1.25rem; background: #ffffff; }
    .price { font-size: 2.25rem; font-weight: 700; margin: 0.5rem 0; }
    .meta { color: #6b7280; font-size: 0.875rem; }
  </style>
</head>
<body>
  <div class="notice">
    <strong>Controlled Demo Page:</strong> Shadow Market operates this public competitor pricing page to verify live Keenable Page Monitor triggers and Standard Webhooks delivery on stage.
  </div>
  <h1>${escapeHtml(state.competitor_name)}</h1>
  <p>${escapeHtml(state.headline)}</p>
  <section class="card" id="pricing">
    <h2>${escapeHtml(state.plan_name)}</h2>
    <p class="price">${escapeHtml(majorPrice)} ${escapeHtml(state.currency)} <span class="meta">/ ${escapeHtml(state.unit)}</span></p>
    <ul>
      <li>Included quota: ${state.units_included} high-resolution API generations</li>
      <li>Effective per-image rate: ${escapeHtml(perImageMajor)} ${escapeHtml(state.currency)} per image</li>
      <li>Billing model: prepaid developer credit pack, instant REST API key</li>
    </ul>
    <p class="meta">Pricing version v${state.version} · Effective ${escapeHtml(state.updated_at)}</p>
  </section>
</body>
</html>`;
}

export async function ensureControlledCompetitorRow(db: D1Database, workerOrigin: string): Promise<void> {
  const baseComp = SEED_COMPETITORS.find((c) => c.id === CONTROLLED_DEMO_COMPETITOR_ID);
  await upsertCompetitor(db, {
    id: CONTROLLED_DEMO_COMPETITOR_ID,
    name: baseComp?.name ?? "NovaPulse AI (Controlled Demo)",
    homepage: `${workerOrigin}/demo-competitor`,
    pricing_url: `${workerOrigin}/demo-competitor/pricing`,
    category: "image_generation",
  });
}

/**
 * Ensures an active Keenable Monitor exists for the target URL and persists its signing secret in D1.
 */
export async function ensureCompetitorMonitor(params: {
  db: D1Database;
  keenable: KeenableClient;
  workerOrigin: string;
  competitorId?: string;
  targetUrl?: string;
  name?: string;
  envWebhookSecret?: string;
  nowIso?: string;
}): Promise<{ monitor: StoredMonitor; created: boolean; note?: string }> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const competitorId = params.competitorId ?? CONTROLLED_DEMO_COMPETITOR_ID;
  const targetUrl = params.targetUrl ?? `${params.workerOrigin}/demo-competitor/pricing`;
  const webhookUrl = `${params.workerOrigin}/api/webhooks/keenable`;
  const monitorName = params.name ?? "NovaPulse AI controlled pricing monitor";

  await ensureControlledCompetitorRow(params.db, params.workerOrigin);

  // 1. Reuse existing active monitor stored in D1 if it already watches targetUrl and has a signing secret.
  const localMonitors = await listMonitors(params.db);
  const reusableLocal = localMonitors.find(
    (m) =>
      m.target_url === targetUrl &&
      m.status === "active" &&
      Boolean(m.webhook_secret || params.envWebhookSecret),
  );
  if (reusableLocal) {
    return { monitor: reusableLocal, created: false };
  }

  // 2. Check organization monitors on Keenable before creating a duplicate.
  const remoteMonitors = await params.keenable.listMonitors();
  const matchingRemote = remoteMonitors.find(
    (m) =>
      m.status === "active" &&
      m.type === "page" &&
      m.page?.url === targetUrl &&
      m.webhook?.url === webhookUrl,
  );
  if (matchingRemote && params.envWebhookSecret) {
    const stored: StoredMonitor = {
      id: matchingRemote.id,
      competitor_id: competitorId,
      name: matchingRemote.name ?? monitorName,
      type: "page",
      target_url: targetUrl,
      query: null,
      status: matchingRemote.status,
      webhook_url: webhookUrl,
      webhook_secret: params.envWebhookSecret,
      last_run_id: null,
      last_triggered_at: null,
      created_at: matchingRemote.created_at ?? nowIso,
      updated_at: nowIso,
    };
    await upsertMonitor(params.db, stored);
    return { monitor: stored, created: false };
  }

  // 3. Create a fresh page monitor on Keenable so the 201 response gives us `webhook.secret`.
  const idempotencyKey = `shadow-market-${competitorId}-${nowIso.slice(0, 16)}`;
  try {
    const created = await params.keenable.createPageMonitor({
      name: monitorName,
      url: targetUrl,
      watchFor: "price changes, new or discounted credit packs, and per-image rate updates",
      webhookUrl,
      idempotencyKey,
      metadata: {
        competitor_id: competitorId,
        workstream: "market",
      },
      includeOutputSchema: true,
    });

    const secret = created.webhook?.secret ?? params.envWebhookSecret ?? null;
    const stored: StoredMonitor = {
      id: created.id,
      competitor_id: competitorId,
      name: created.name ?? monitorName,
      type: "page",
      target_url: targetUrl,
      query: null,
      status: created.status,
      webhook_url: webhookUrl,
      webhook_secret: secret,
      last_run_id: null,
      last_triggered_at: null,
      created_at: created.created_at ?? nowIso,
      updated_at: nowIso,
    };
    await upsertMonitor(params.db, stored);
    return {
      monitor: stored,
      created: true,
      note: "Baseline run queued automatically by Keenable.",
    };
  } catch (err) {
    // Fallback to a search monitor if the org does not have `type: "page"` rolled out yet.
    if (err instanceof KeenableApiError && err.code === "monitor_option_not_supported") {
      const createdSearch = await params.keenable.createSearchMonitor({
        name: `${monitorName} (topic fallback)`,
        query: "AI image generation API pricing change or new model launch",
        includeDomains: ["fal.ai", "replicate.com", "recraft.ai", "ideogram.ai"],
        webhookUrl,
        idempotencyKey: `${idempotencyKey}-search`,
        metadata: {
          competitor_id: "cmp_falai",
          workstream: "market",
        },
      });
      const storedSearch: StoredMonitor = {
        id: createdSearch.id,
        competitor_id: "cmp_falai",
        name: createdSearch.name ?? monitorName,
        type: "search",
        target_url: targetUrl,
        query: createdSearch.search?.query ?? null,
        status: createdSearch.status,
        webhook_url: webhookUrl,
        webhook_secret: createdSearch.webhook?.secret ?? params.envWebhookSecret ?? null,
        last_run_id: null,
        last_triggered_at: null,
        created_at: createdSearch.created_at ?? nowIso,
        updated_at: nowIso,
      };
      await upsertMonitor(params.db, storedSearch);
      return {
        monitor: storedSearch,
        created: true,
        note: "Organization has not enabled page monitors yet; created search monitor fallback.",
      };
    }
    throw err;
  }
}

export interface TriggerDashboardRequest {
  price_cents?: number;
  plan_name?: string;
  headline?: string;
  monitor_id?: string;
  reset?: boolean;
  allow_fixture_fallback?: boolean;
}

export interface TriggerDashboardResult {
  ok: boolean;
  mode: "keenable_live" | "fixture_fallback";
  monitor: ReturnType<typeof toPublicMonitorView> | null;
  run_id: string | null;
  run_status: string | null;
  demo_competitor: DemoCompetitorState;
  fallback_record: MarketRecord | null;
  webhook_endpoint: string;
  message: string;
}

/**
 * Invoked by the Dashboard trigger button (`POST /api/monitors/trigger`):
 * 1. Mutates the controlled competitor's public pricing page (`/demo-competitor/pricing`).
 * 2. Ensures a Keenable Page Monitor is active and calls `POST /v1/monitors/{id}/trigger`.
 * 3. Falls back cleanly to an honest `source: "fixture"` record if offline or keyless on stage.
 */
export async function triggerMonitorFromDashboard(params: {
  db: D1Database;
  keenable: KeenableClient;
  workerOrigin: string;
  body: TriggerDashboardRequest;
  envWebhookSecret?: string;
  nowIso?: string;
}): Promise<TriggerDashboardResult> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const webhookEndpoint = `${params.workerOrigin}/api/webhooks/keenable`;
  await ensureControlledCompetitorRow(params.db, params.workerOrigin);

  const current = await getDemoCompetitorState(params.db);
  let nextState: DemoCompetitorState;

  if (params.body.reset) {
    await deleteTriggerFallbackRecords(params.db);
    nextState = {
      ...DEFAULT_DEMO_COMPETITOR_STATE,
      version: current.version + 1,
      updated_at: nowIso,
    };
  } else {
    const defaultToggledCents = current.price_cents <= 250 ? 450 : 220;
    const rawPriceCents =
      typeof params.body.price_cents === "number" && Number.isFinite(params.body.price_cents)
        ? Math.max(50, Math.round(params.body.price_cents))
        : defaultToggledCents;
    const isDiscounted = rawPriceCents < current.price_cents;
    nextState = {
      id: "default",
      competitor_id: CONTROLLED_DEMO_COMPETITOR_ID,
      competitor_name: current.competitor_name,
      plan_name:
        params.body.plan_name?.trim() || (isDiscounted ? "Turbo Flash Credit Pack" : "Developer Credit Pack"),
      price_cents: rawPriceCents,
      currency: "EUR",
      unit: current.unit,
      units_included: current.units_included,
      headline:
        params.body.headline?.trim() ||
        (isDiscounted
          ? `NovaPulse V2 Turbo cuts ${current.units_included}-image API pack from ${(current.price_cents / 100).toFixed(2)} EUR to ${(rawPriceCents / 100).toFixed(2)} EUR.`
          : `NovaPulse AI updates ${current.units_included}-image API pack to ${(rawPriceCents / 100).toFixed(2)} EUR.`),
      version: current.version + 1,
      updated_at: nowIso,
    };
  }

  await updateDemoCompetitorState(params.db, nextState);

  if (params.keenable.hasApiKey) {
    try {
      const existingSelected = params.body.monitor_id
        ? await getMonitorById(params.db, params.body.monitor_id)
        : null;

      const ensured = existingSelected
        ? { monitor: existingSelected, created: false, note: undefined }
        : await ensureCompetitorMonitor({
            db: params.db,
            keenable: params.keenable,
            workerOrigin: params.workerOrigin,
            envWebhookSecret: params.envWebhookSecret,
            nowIso,
          });

      // If the monitor was just created, Keenable already queued its baseline run; otherwise fire trigger().
      let runId: string | null = null;
      let runStatus = "queued";
      if (!ensured.created) {
        try {
          const run = await params.keenable.triggerMonitor(ensured.monitor.id);
          runId = run.id;
          runStatus = run.status;
        } catch (triggerErr) {
          if (triggerErr instanceof KeenableApiError && triggerErr.code === "run_in_progress") {
            runId = ensured.monitor.last_run_id;
            runStatus = "running";
          } else {
            throw triggerErr;
          }
        }
      }

      const updatedMonitor: StoredMonitor = {
        ...ensured.monitor,
        last_run_id: runId ?? ensured.monitor.last_run_id,
        last_triggered_at: nowIso,
        updated_at: nowIso,
      };
      await upsertMonitor(params.db, updatedMonitor);

      return {
        ok: true,
        mode: "keenable_live",
        monitor: toPublicMonitorView(updatedMonitor),
        run_id: runId,
        run_status: runStatus,
        demo_competitor: nextState,
        fallback_record: null,
        webhook_endpoint: webhookEndpoint,
        message: ensured.created
          ? "Monitor created and baseline run queued on Keenable. Trigger again in a few seconds to fire a live diff webhook."
          : "Updated controlled competitor page and triggered Keenable monitor run; awaiting signed webhook delivery.",
      };
    } catch (err) {
      if (params.body.allow_fixture_fallback === false) {
        throw err;
      }
      // Stage resilience rule (AGENTS.md Rule 5): fall back cleanly and state clearly that it is a fixture.
      const fallbackRecord = MarketRecord.parse({
        id: makeContractId("mkt", `trigfixv${nextState.version}`),
        competitor_id: CONTROLLED_DEMO_COMPETITOR_ID,
        observed_at: nowIso,
        captured_at: nowIso,
        kind: "price",
        title: `${nextState.competitor_name}: ${nextState.plan_name} at ${(nextState.price_cents / 100).toFixed(2)} ${nextState.currency}`,
        summary: `${nextState.headline} (Recorded in stage fixture fallback mode.)`,
        data: {
          currency: nextState.currency,
          controlled_demo: true,
          fallback_reason: err instanceof Error ? err.message : String(err),
          plans: [
            {
              name: nextState.plan_name,
              price_cents: nextState.price_cents,
              unit: nextState.unit,
              units_included: nextState.units_included,
            },
          ],
        },
        source: "fixture",
        source_url: `${params.workerOrigin}/demo-competitor/pricing`,
      });
      await upsertMarketRecord(params.db, fallbackRecord);
      return {
        ok: true,
        mode: "fixture_fallback",
        monitor: null,
        run_id: null,
        run_status: null,
        demo_competitor: nextState,
        fallback_record: fallbackRecord,
        webhook_endpoint: webhookEndpoint,
        message: "Keenable API unavailable; stored competitor price change in fixture fallback mode.",
      };
    }
  }

  if (params.body.allow_fixture_fallback === false) {
    throw new KeenableApiError({
      message: "KEENABLE_API_KEY is not configured on Worker.",
      status: 503,
      code: "missing_api_key",
    });
  }

  const fixtureRecord = MarketRecord.parse({
    id: makeContractId("mkt", `trigfixv${nextState.version}`),
    competitor_id: CONTROLLED_DEMO_COMPETITOR_ID,
    observed_at: nowIso,
    captured_at: nowIso,
    kind: "price",
    title: `${nextState.competitor_name}: ${nextState.plan_name} at ${(nextState.price_cents / 100).toFixed(2)} ${nextState.currency}`,
    summary: `${nextState.headline} (Recorded in fixture mode because KEENABLE_API_KEY is not set)`,
    data: {
      currency: nextState.currency,
      controlled_demo: true,
      fallback_reason: "missing_api_key",
      plans: [
        {
          name: nextState.plan_name,
          price_cents: nextState.price_cents,
          unit: nextState.unit,
          units_included: nextState.units_included,
        },
      ],
    },
    source: "fixture",
    source_url: `${params.workerOrigin}/demo-competitor/pricing`,
  });
  await upsertMarketRecord(params.db, fixtureRecord);

  return {
    ok: true,
    mode: "fixture_fallback",
    monitor: null,
    run_id: null,
    run_status: null,
    demo_competitor: nextState,
    fallback_record: fixtureRecord,
    webhook_endpoint: webhookEndpoint,
    message: "KEENABLE_API_KEY not configured; stored price change as a clearly labeled fixture record.",
  };
}

function buildRecordFromWebhookEvent(params: {
  event: KeenableWebhookEvent;
  competitorId: string;
  competitorName: string;
  capturedAt: string;
}): MarketRecord | null {
  const { event, competitorId, competitorName, capturedAt } = params;

  if (
    event.type === "monitor.page.changed" ||
    (event.type === "monitor.run.completed" &&
      event.data.run?.changes?.changed &&
      !event.data.run.changes.baseline)
  ) {
    const page = event.data.page;
    const changes = event.data.run?.changes;
    const summaryText =
      page?.summary ??
      changes?.summary ??
      (changes?.items && changes.items.length > 0 ? changes.items.join("; ") : null) ??
      `${competitorName} pricing page updated.`;
    const sourceUrl = page?.url ?? null;
    const structured = event.data.run?.output?.structured;

    const extractedPlans: Array<{ name: string; price_cents: number; unit: string }> = [];
    let currency = "EUR";
    if (structured && typeof structured === "object" && !Array.isArray(structured)) {
      const rec = structured as Record<string, unknown>;
      if (typeof rec.currency === "string" && /^[A-Za-z]{3}$/.test(rec.currency)) {
        currency = rec.currency.toUpperCase();
      }
      if (Array.isArray(rec.plans)) {
        for (const p of rec.plans) {
          if (typeof p === "object" && p !== null) {
            const planObj = p as Record<string, unknown>;
            if (typeof planObj.price_amount === "number" && Number.isFinite(planObj.price_amount)) {
              extractedPlans.push({
                name: typeof planObj.name === "string" ? planObj.name : "Plan",
                price_cents: toIntegerCents(planObj.price_amount),
                unit: typeof planObj.unit === "string" ? planObj.unit : "unit",
              });
            }
          }
        }
      }
    }

    if (extractedPlans.length === 0) {
      const fromText = extractPricesFromMarkdown(
        [summaryText, ...(page?.items ?? []), ...(changes?.items ?? [])].join(" "),
      );
      currency = fromText.currency;
      extractedPlans.push(...fromText.plans);
    }

    const observedAt = normalizeIsoTimestamp(event.created_at, capturedAt);
    const leadPlan = extractedPlans[0];
    const title = leadPlan
      ? `${competitorName} price change: ${(leadPlan.price_cents / 100).toFixed(2)} ${currency} (${leadPlan.unit})`
      : `${competitorName} pricing page changed`;

    return MarketRecord.parse({
      id: makeContractId("mkt", `mon${event.id.replace(/^evt_/, "").slice(0, 20)}`),
      competitor_id: competitorId,
      observed_at: observedAt,
      captured_at: capturedAt,
      kind: "price",
      title: title.slice(0, 140),
      summary: summaryText.slice(0, 320),
      data: {
        monitor_id: event.data.monitor_id,
        event_id: event.id,
        version: page?.version ?? changes?.version ?? null,
        currency,
        plans: extractedPlans,
        items: page?.items ?? changes?.items ?? [],
        diff: page?.change ?? changes?.diff ?? null,
      },
      source: "keenable_monitor",
      source_url: sourceUrl,
    });
  }

  if (event.type === "monitor.result.found" || event.type === "monitor.result.changed") {
    const result = event.data.result;
    if (!result?.url) return null;
    const observedAt = normalizeIsoTimestamp(
      result.published_at ?? result.matched_at ?? event.created_at,
      capturedAt,
    );
    const title = (result.title ?? `${competitorName} market update`).slice(0, 140);
    const summary = (result.summary ?? title).slice(0, 320);

    return MarketRecord.parse({
      id: makeContractId("mkt", `mon${event.id.replace(/^evt_/, "").slice(0, 20)}`),
      competitor_id: competitorId,
      observed_at: observedAt,
      captured_at: capturedAt,
      kind: event.type === "monitor.result.changed" ? "price" : "news",
      title,
      summary,
      data: {
        monitor_id: event.data.monitor_id,
        event_id: event.id,
        importance: result.importance ?? null,
        change: result.change ?? null,
      },
      source: "keenable_monitor",
      source_url: result.url,
    });
  }

  return null;
}

/**
 * Verifies Standard Webhooks signature on raw body, deduplicates by `event.id`, and writes `MarketRecord`.
 */
export async function handleKeenableWebhookRequest(params: {
  request: Request;
  db: D1Database;
  envWebhookSecret?: string;
  nowUnixSeconds?: number;
  nowIso?: string;
}): Promise<Response> {
  const rawBody = await params.request.text();
  const capturedAt = params.nowIso ?? new Date().toISOString();

  // Extract candidate monitor_id only to look up its stored signing secret; never trust unverified fields.
  const unverifiedPreview = parseKeenableWebhookEvent(rawBody);
  const storedMonitor = unverifiedPreview
    ? await getMonitorById(params.db, unverifiedPreview.data.monitor_id)
    : null;

  const candidateSecrets = Array.from(
    new Set(
      [storedMonitor?.webhook_secret, params.envWebhookSecret]
        .map((s) => s?.trim())
        .filter((s): s is string => Boolean(s && s.length > 0)),
    ),
  );

  if (candidateSecrets.length === 0) {
    return Response.json({ error: "webhook_secret_not_configured" }, { status: 503 });
  }

  let verified = false;
  for (const secret of candidateSecrets) {
    const ok = await verifyKeenableWebhookSignature({
      rawBody,
      headers: params.request.headers,
      secret,
      nowUnixSeconds: params.nowUnixSeconds,
    });
    if (ok) {
      verified = true;
      break;
    }
  }

  if (!verified) {
    return Response.json({ error: "invalid_webhook_signature" }, { status: 400 });
  }

  const event = parseKeenableWebhookEvent(rawBody);
  if (!event) {
    return Response.json({ error: "invalid_webhook_payload" }, { status: 400 });
  }

  const headerWebhookId = params.request.headers.get("webhook-id")?.trim();
  if (headerWebhookId && headerWebhookId !== event.id) {
    return Response.json({ error: "webhook_id_mismatch" }, { status: 400 });
  }

  // Idempotency check by event.id (Standard Webhooks retry safety).
  const existing = await getWebhookEvent(params.db, event.id);
  if (existing) {
    return Response.json({
      ok: true,
      duplicate: true,
      event_id: event.id,
      record_id: existing.record_id,
    });
  }

  const { competitors } = await listCompetitors(params.db);
  const metadataCompetitorId = event.metadata?.competitor_id;
  const resolvedCompetitorId =
    (metadataCompetitorId && competitors.some((c) => c.id === metadataCompetitorId)
      ? metadataCompetitorId
      : null) ??
    storedMonitor?.competitor_id ??
    CONTROLLED_DEMO_COMPETITOR_ID;

  const matchedCompetitor = competitors.find((c) => c.id === resolvedCompetitorId);
  const competitorName = matchedCompetitor?.name ?? "NovaPulse AI (Controlled Demo)";

  const record = buildRecordFromWebhookEvent({
    event,
    competitorId: resolvedCompetitorId,
    competitorName,
    capturedAt,
  });

  if (record) {
    await upsertMarketRecord(params.db, record);
  }

  if (event.type === "monitor.disabled" && storedMonitor) {
    await upsertMonitor(params.db, {
      ...storedMonitor,
      status: "disabled",
      updated_at: capturedAt,
    });
  }

  await saveWebhookEvent(params.db, {
    event_id: event.id,
    monitor_id: event.data.monitor_id,
    event_type: event.type,
    received_at: capturedAt,
    record_id: record?.id ?? null,
    payload_summary: record?.summary ?? event.data.reason ?? event.type,
  });

  return Response.json({
    ok: true,
    duplicate: false,
    event_id: event.id,
    event_type: event.type,
    record_id: record?.id ?? null,
  });
}
