import { Competitor, MarketRecord, type MarketRecordKind, type MarketSource } from "@arctic/contracts";
import { ACTIVE_MARKET } from "@arctic/contracts/market-profile";
import {
  DEFAULT_DEMO_COMPETITOR_STATE,
  type DemoCompetitorState,
  FIXTURE_MARKET_RECORDS,
  SEED_COMPETITORS,
} from "./fixtures.ts";

export interface StoredMonitor {
  id: string;
  competitor_id: string;
  name: string;
  type: "page" | "search";
  target_url: string | null;
  query: string | null;
  status: string;
  webhook_url: string | null;
  webhook_secret: string | null;
  last_run_id: string | null;
  last_triggered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicMonitorView {
  id: string;
  competitor_id: string;
  name: string;
  type: "page" | "search";
  target_url: string | null;
  query: string | null;
  status: string;
  webhook_url: string | null;
  has_webhook_secret: boolean;
  last_run_id: string | null;
  last_triggered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface StoredWebhookEvent {
  event_id: string;
  monitor_id: string;
  event_type: string;
  received_at: string;
  record_id: string | null;
  payload_summary: string | null;
}

export interface RecordFilterOptions {
  competitorId?: string | null;
  from?: string | null;
  to?: string | null;
  kind?: MarketRecordKind | null;
  source?: MarketSource | null;
  excludeFixtures?: boolean;
}

/** Contracts require `^(cmp|mkt)_[A-Za-z0-9]+$` with no extra underscores or punctuation. */
export function makeContractId(prefix: "cmp" | "mkt", rawToken: string): string {
  const cleaned = rawToken.replace(/[^A-Za-z0-9]/g, "").slice(0, 40);
  const suffix = cleaned.length > 0 ? cleaned : crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  return `${prefix}_${suffix}`;
}

export function normalizeIsoTimestamp(value: string | null | undefined, fallbackIso: string): string {
  if (!value) {
    return fallbackIso;
  }
  const trimmed = value.trim();
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) {
    return fallbackIso;
  }
  // Ensure an explicit timezone offset is present for z.iso.datetime({ offset: true }).
  if (/[Zz]$|[+-]\d{2}:\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  return new Date(parsed).toISOString();
}

export function toPublicMonitorView(monitor: StoredMonitor): PublicMonitorView {
  return {
    id: monitor.id,
    competitor_id: monitor.competitor_id,
    name: monitor.name,
    type: monitor.type,
    target_url: monitor.target_url,
    query: monitor.query,
    status: monitor.status,
    webhook_url: monitor.webhook_url,
    has_webhook_secret: Boolean(monitor.webhook_secret && monitor.webhook_secret.length > 0),
    last_run_id: monitor.last_run_id,
    last_triggered_at: monitor.last_triggered_at,
    created_at: monitor.created_at,
    updated_at: monitor.updated_at,
  };
}

function parseJsonObject(jsonText: unknown): Record<string, unknown> {
  if (typeof jsonText !== "string" || jsonText.length === 0) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore malformed JSON and return empty object.
  }
  return {};
}

export function filterMarketRecords(
  records: MarketRecord[],
  filters: RecordFilterOptions = {},
): MarketRecord[] {
  const fromMs = filters.from ? Date.parse(filters.from) : Number.NaN;
  const toMs = filters.to ? Date.parse(filters.to) : Number.NaN;

  return records
    .filter((record) => {
      if (filters.competitorId && record.competitor_id !== filters.competitorId) {
        return false;
      }
      if (filters.kind && record.kind !== filters.kind) {
        return false;
      }
      if (filters.source && record.source !== filters.source) {
        return false;
      }
      if (filters.excludeFixtures && record.source === "fixture") {
        return false;
      }
      const observedMs = Date.parse(record.observed_at);
      if (!Number.isNaN(fromMs) && observedMs < fromMs) {
        return false;
      }
      if (!Number.isNaN(toMs) && observedMs > toMs) {
        return false;
      }
      return true;
    })
    .sort((a, b) => Date.parse(b.observed_at) - Date.parse(a.observed_at));
}

export async function listCompetitors(
  db: D1Database | undefined,
): Promise<{ competitors: Competitor[]; fallback: boolean }> {
  if (!db) {
    return { competitors: SEED_COMPETITORS, fallback: true };
  }
  try {
    const res = await db.prepare("SELECT * FROM market_competitors ORDER BY id ASC").all();
    const rows = res.results ?? [];
    if (rows.length === 0) {
      return { competitors: SEED_COMPETITORS, fallback: true };
    }
    const competitors: Competitor[] = [];
    for (const row of rows) {
      const parsed = Competitor.parse({
        id: row.id,
        name: row.name,
        homepage: row.homepage,
        pricing_url: row.pricing_url ?? null,
        category: row.category,
      });
      if (parsed.category === ACTIVE_MARKET.category) competitors.push(parsed);
    }
    if (competitors.length === 0) {
      return { competitors: SEED_COMPETITORS, fallback: true };
    }
    return { competitors, fallback: false };
  } catch {
    return { competitors: SEED_COMPETITORS, fallback: true };
  }
}

export async function upsertCompetitor(db: D1Database, competitor: Competitor): Promise<Competitor> {
  const parsed = Competitor.parse(competitor);
  await db
    .prepare(
      `INSERT INTO market_competitors (id, name, homepage, pricing_url, category)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         homepage = excluded.homepage,
         pricing_url = excluded.pricing_url,
         category = excluded.category`,
    )
    .bind(parsed.id, parsed.name, parsed.homepage, parsed.pricing_url, parsed.category)
    .run();
  return parsed;
}

/** Competitors stored for another product category, for example seed rows left from another profile. */
async function foreignCompetitorIds(db: D1Database): Promise<Set<string>> {
  const res = await db.prepare("SELECT * FROM market_competitors ORDER BY id ASC").all();
  const ids = new Set<string>();
  for (const row of res.results ?? []) {
    if (row.category !== ACTIVE_MARKET.category) ids.add(String(row.id));
  }
  return ids;
}

export async function listMarketRecords(
  db: D1Database | undefined,
  filters: RecordFilterOptions = {},
): Promise<{ records: MarketRecord[]; dbFallback: boolean }> {
  if (!db) {
    return { records: filterMarketRecords(FIXTURE_MARKET_RECORDS, filters), dbFallback: true };
  }
  try {
    const res = await db.prepare("SELECT * FROM market_records ORDER BY observed_at DESC").all();
    const rows = res.results ?? [];
    if (rows.length === 0) {
      return { records: filterMarketRecords(FIXTURE_MARKET_RECORDS, filters), dbFallback: true };
    }
    const foreign = await foreignCompetitorIds(db);
    const parsedRecords: MarketRecord[] = [];
    for (const row of rows) {
      if (foreign.has(String(row.competitor_id))) continue;
      parsedRecords.push(
        MarketRecord.parse({
          id: row.id,
          competitor_id: row.competitor_id,
          observed_at: row.observed_at,
          captured_at: row.captured_at,
          kind: row.kind,
          title: row.title,
          summary: row.summary,
          data: parseJsonObject(row.data_json),
          source: row.source,
          source_url: row.source_url ?? null,
        }),
      );
    }
    return { records: filterMarketRecords(parsedRecords, filters), dbFallback: false };
  } catch {
    return { records: filterMarketRecords(FIXTURE_MARKET_RECORDS, filters), dbFallback: true };
  }
}

export async function upsertMarketRecord(db: D1Database, record: MarketRecord): Promise<MarketRecord> {
  const parsed = MarketRecord.parse(record);
  await db
    .prepare(
      `INSERT INTO market_records (
         id, competitor_id, observed_at, captured_at, kind, title, summary, data_json, source, source_url
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         competitor_id = excluded.competitor_id,
         observed_at = excluded.observed_at,
         captured_at = excluded.captured_at,
         kind = excluded.kind,
         title = excluded.title,
         summary = excluded.summary,
         data_json = excluded.data_json,
         source = excluded.source,
         source_url = excluded.source_url`,
    )
    .bind(
      parsed.id,
      parsed.competitor_id,
      parsed.observed_at,
      parsed.captured_at,
      parsed.kind,
      parsed.title,
      parsed.summary,
      JSON.stringify(parsed.data),
      parsed.source,
      parsed.source_url,
    )
    .run();
  return parsed;
}

export async function deleteTriggerFallbackRecords(db: D1Database): Promise<void> {
  try {
    await db.prepare("DELETE FROM market_records WHERE id LIKE 'mkt_trigfix%'").run();
  } catch {
    // Ignore if table is unavailable in fallback mode.
  }
}

export async function listMonitors(db: D1Database | undefined): Promise<StoredMonitor[]> {
  if (!db) {
    return [];
  }
  try {
    const res = await db.prepare("SELECT * FROM market_monitors ORDER BY created_at DESC").all();
    return (res.results ?? []).map((row) => ({
      id: String(row.id),
      competitor_id: String(row.competitor_id),
      name: String(row.name),
      type: row.type === "search" ? "search" : "page",
      target_url: typeof row.target_url === "string" ? row.target_url : null,
      query: typeof row.query === "string" ? row.query : null,
      status: String(row.status),
      webhook_url: typeof row.webhook_url === "string" ? row.webhook_url : null,
      webhook_secret: typeof row.webhook_secret === "string" ? row.webhook_secret : null,
      last_run_id: typeof row.last_run_id === "string" ? row.last_run_id : null,
      last_triggered_at: typeof row.last_triggered_at === "string" ? row.last_triggered_at : null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    }));
  } catch {
    return [];
  }
}

export async function getMonitorById(
  db: D1Database | undefined,
  monitorId: string,
): Promise<StoredMonitor | null> {
  const all = await listMonitors(db);
  return all.find((m) => m.id === monitorId) ?? null;
}

export async function upsertMonitor(db: D1Database, monitor: StoredMonitor): Promise<StoredMonitor> {
  await db
    .prepare(
      `INSERT INTO market_monitors (
         id, competitor_id, name, type, target_url, query, status, webhook_url, webhook_secret,
         last_run_id, last_triggered_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         competitor_id = excluded.competitor_id,
         name = excluded.name,
         type = excluded.type,
         target_url = excluded.target_url,
         query = excluded.query,
         status = excluded.status,
         webhook_url = excluded.webhook_url,
         webhook_secret = COALESCE(excluded.webhook_secret, market_monitors.webhook_secret),
         last_run_id = COALESCE(excluded.last_run_id, market_monitors.last_run_id),
         last_triggered_at = COALESCE(excluded.last_triggered_at, market_monitors.last_triggered_at),
         updated_at = excluded.updated_at`,
    )
    .bind(
      monitor.id,
      monitor.competitor_id,
      monitor.name,
      monitor.type,
      monitor.target_url,
      monitor.query,
      monitor.status,
      monitor.webhook_url,
      monitor.webhook_secret,
      monitor.last_run_id,
      monitor.last_triggered_at,
      monitor.created_at,
      monitor.updated_at,
    )
    .run();
  return monitor;
}

export async function getWebhookEvent(db: D1Database, eventId: string): Promise<StoredWebhookEvent | null> {
  const row = await db
    .prepare("SELECT * FROM market_webhook_events WHERE event_id = ?")
    .bind(eventId)
    .first<Record<string, unknown>>();
  if (!row) {
    return null;
  }
  return {
    event_id: String(row.event_id),
    monitor_id: String(row.monitor_id),
    event_type: String(row.event_type),
    received_at: String(row.received_at),
    record_id: typeof row.record_id === "string" ? row.record_id : null,
    payload_summary: typeof row.payload_summary === "string" ? row.payload_summary : null,
  };
}

export async function saveWebhookEvent(db: D1Database, event: StoredWebhookEvent): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO market_webhook_events (
         event_id, monitor_id, event_type, received_at, record_id, payload_summary
       ) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      event.event_id,
      event.monitor_id,
      event.event_type,
      event.received_at,
      event.record_id,
      event.payload_summary,
    )
    .run();
}

export async function getDemoCompetitorState(db: D1Database | undefined): Promise<DemoCompetitorState> {
  if (!db) {
    return { ...DEFAULT_DEMO_COMPETITOR_STATE };
  }
  try {
    const row = await db
      .prepare("SELECT * FROM market_demo_competitor_state WHERE id = 'default'")
      .first<Record<string, unknown>>();
    if (!row) {
      return { ...DEFAULT_DEMO_COMPETITOR_STATE };
    }
    return {
      id: String(row.id),
      competitor_id: String(row.competitor_id),
      competitor_name: String(row.competitor_name),
      plan_name: String(row.plan_name),
      price_cents: Math.round(Number(row.price_cents)),
      currency: String(row.currency),
      unit: String(row.unit),
      units_included: Math.round(Number(row.units_included)),
      headline: String(row.headline),
      version: Math.round(Number(row.version)),
      updated_at: String(row.updated_at),
    };
  } catch {
    return { ...DEFAULT_DEMO_COMPETITOR_STATE };
  }
}

export async function updateDemoCompetitorState(
  db: D1Database,
  next: DemoCompetitorState,
): Promise<DemoCompetitorState> {
  await db
    .prepare(
      `INSERT INTO market_demo_competitor_state (
         id, competitor_id, competitor_name, plan_name, price_cents, currency, unit, units_included, headline, version, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         competitor_id = excluded.competitor_id,
         competitor_name = excluded.competitor_name,
         plan_name = excluded.plan_name,
         price_cents = excluded.price_cents,
         currency = excluded.currency,
         unit = excluded.unit,
         units_included = excluded.units_included,
         headline = excluded.headline,
         version = excluded.version,
         updated_at = excluded.updated_at`,
    )
    .bind(
      next.id,
      next.competitor_id,
      next.competitor_name,
      next.plan_name,
      Math.round(next.price_cents),
      next.currency,
      next.unit,
      Math.round(next.units_included),
      next.headline,
      Math.round(next.version),
      next.updated_at,
    )
    .run();
  return next;
}
