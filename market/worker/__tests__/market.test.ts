import { ACTIVE_PRODUCT, Competitor, MarketRecord } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEMO_COMPETITOR_STATE,
  type DemoCompetitorState,
  FIXTURE_MARKET_RECORDS,
  SEED_COMPETITORS,
} from "../fixtures.ts";
import { createMarketHandler, type Env } from "../index.ts";
import { signKeenableWebhookForTest, verifyKeenableWebhookSignature } from "../keenable.ts";

/** These tests pin the LumenFrame demo; a fork with another active profile skips them. */
const LUMENFRAME = ACTIVE_PRODUCT.slug === "lumenframe";

interface MemoryMarketStore {
  competitors: Array<Record<string, unknown>>;
  records: Array<Record<string, unknown>>;
  monitors: Array<Record<string, unknown>>;
  webhookEvents: Array<Record<string, unknown>>;
  demoState: DemoCompetitorState;
}

function createMemoryMarketD1(seedInitial = true): { db: D1Database; store: MemoryMarketStore } {
  const store: MemoryMarketStore = {
    competitors: seedInitial ? SEED_COMPETITORS.map((c) => ({ ...c })) : [],
    records: seedInitial
      ? FIXTURE_MARKET_RECORDS.map((r) => ({
          id: r.id,
          competitor_id: r.competitor_id,
          observed_at: r.observed_at,
          captured_at: r.captured_at,
          kind: r.kind,
          title: r.title,
          summary: r.summary,
          data_json: JSON.stringify(r.data),
          source: r.source,
          source_url: r.source_url,
        }))
      : [],
    monitors: [],
    webhookEvents: [],
    demoState: { ...DEFAULT_DEMO_COMPETITOR_STATE },
  };

  function executeSql(sql: string, params: unknown[]): unknown[] {
    const norm = sql.replace(/\s+/g, " ").trim().toUpperCase();

    if (norm === "SELECT 1 AS OK") {
      return [{ ok: 1 }];
    }
    if (norm.startsWith("SELECT * FROM MARKET_COMPETITORS")) {
      return [...store.competitors];
    }
    if (norm.startsWith("INSERT INTO MARKET_COMPETITORS")) {
      const row = {
        id: params[0],
        name: params[1],
        homepage: params[2],
        pricing_url: params[3],
        category: params[4],
      };
      const idx = store.competitors.findIndex((c) => c.id === row.id);
      if (idx >= 0) store.competitors[idx] = row;
      else store.competitors.push(row);
      return [];
    }
    if (norm.startsWith("SELECT * FROM MARKET_RECORDS")) {
      return [...store.records];
    }
    if (norm.startsWith("DELETE FROM MARKET_RECORDS WHERE ID LIKE 'MKT_TRIGFIX%'")) {
      store.records = store.records.filter((r) => !String(r.id).startsWith("mkt_trigfix"));
      return [];
    }
    if (norm.startsWith("INSERT INTO MARKET_RECORDS")) {
      const row = {
        id: params[0],
        competitor_id: params[1],
        observed_at: params[2],
        captured_at: params[3],
        kind: params[4],
        title: params[5],
        summary: params[6],
        data_json: params[7],
        source: params[8],
        source_url: params[9],
      };
      const idx = store.records.findIndex((r) => r.id === row.id);
      if (idx >= 0) store.records[idx] = row;
      else store.records.push(row);
      return [];
    }
    if (norm.startsWith("SELECT * FROM MARKET_MONITORS")) {
      return [...store.monitors];
    }
    if (norm.startsWith("INSERT INTO MARKET_MONITORS")) {
      const incomingId = params[0];
      const existing = store.monitors.find((m) => m.id === incomingId);
      const row = {
        id: incomingId,
        competitor_id: params[1],
        name: params[2],
        type: params[3],
        target_url: params[4],
        query: params[5],
        status: params[6],
        webhook_url: params[7],
        webhook_secret: params[8] ?? existing?.webhook_secret ?? null,
        last_run_id: params[9] ?? existing?.last_run_id ?? null,
        last_triggered_at: params[10] ?? existing?.last_triggered_at ?? null,
        created_at: existing?.created_at ?? params[11],
        updated_at: params[12],
      };
      const idx = store.monitors.findIndex((m) => m.id === incomingId);
      if (idx >= 0) store.monitors[idx] = row;
      else store.monitors.push(row);
      return [];
    }
    if (norm.startsWith("SELECT * FROM MARKET_WEBHOOK_EVENTS WHERE EVENT_ID = ?")) {
      return store.webhookEvents.filter((e) => e.event_id === params[0]);
    }
    if (norm.startsWith("INSERT OR IGNORE INTO MARKET_WEBHOOK_EVENTS")) {
      const exists = store.webhookEvents.some((e) => e.event_id === params[0]);
      if (!exists) {
        store.webhookEvents.push({
          event_id: params[0],
          monitor_id: params[1],
          event_type: params[2],
          received_at: params[3],
          record_id: params[4],
          payload_summary: params[5],
        });
      }
      return [];
    }
    if (norm.startsWith("SELECT * FROM MARKET_DEMO_COMPETITOR_STATE")) {
      return [{ ...store.demoState }];
    }
    if (norm.startsWith("INSERT INTO MARKET_DEMO_COMPETITOR_STATE")) {
      store.demoState = {
        id: String(params[0]),
        competitor_id: String(params[1]),
        competitor_name: String(params[2]),
        plan_name: String(params[3]),
        price_cents: Number(params[4]),
        currency: String(params[5]),
        unit: String(params[6]),
        units_included: Number(params[7]),
        headline: String(params[8]),
        version: Number(params[9]),
        updated_at: String(params[10]),
      };
      return [];
    }
    throw new Error(`Unhandled SQL in test D1 mock: ${norm}`);
  }

  const db = {
    prepare(sql: string) {
      let boundParams: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          boundParams = args;
          return stmt;
        },
        async all<T = Record<string, unknown>>() {
          return { results: executeSql(sql, boundParams) as T[], success: true };
        },
        async first<T = Record<string, unknown>>() {
          const rows = executeSql(sql, boundParams) as T[];
          return rows[0] ?? null;
        },
        async run() {
          executeSql(sql, boundParams);
          return { success: true };
        },
      };
      return stmt;
    },
  } as unknown as D1Database;

  return { db, store };
}

const TEST_WEBHOOK_SECRET = `whsec_${btoa("arctic26-keenable-test-signing-key-32b")}`;

describe("market worker, Keenable integration, and Standard Webhooks", () => {
  it.runIf(LUMENFRAME)(
    "validates every seeded competitor and historical fixture record against @arctic/contracts",
    () => {
      expect(SEED_COMPETITORS.length).toBeGreaterThanOrEqual(5);
      for (const comp of SEED_COMPETITORS) {
        expect(() => Competitor.parse(comp)).not.toThrow();
      }
      expect(FIXTURE_MARKET_RECORDS.length).toBeGreaterThanOrEqual(8);
      for (const rec of FIXTURE_MARKET_RECORDS) {
        const parsed = MarketRecord.parse(rec);
        expect(parsed.source).toBe("fixture");
        const plans = parsed.data.plans;
        if (Array.isArray(plans)) {
          for (const p of plans as Array<Record<string, unknown>>) {
            expect(Number.isInteger(p.price_cents)).toBe(true);
          }
        }
      }
    },
  );

  it.runIf(LUMENFRAME)(
    "serves health, time-filtered records, snapshot, and fixture fallback when D1 is empty",
    async () => {
      const { db: emptyDb } = createMemoryMarketD1(false);
      const handler = createMarketHandler();
      const env: Env = { DB: emptyDb };

      const healthRes = await handler.fetch(new Request("https://market.example/api/health"), env);
      expect(healthRes.status).toBe(200);
      expect(await healthRes.json()).toEqual({
        ok: true,
        db: true,
        keenable_key_configured: false,
        webhook_secret_configured: false,
      });

      const novRes = await handler.fetch(
        new Request("https://market.example/api/records?from=2026-11-01T00:00:00Z&to=2026-11-30T23:59:59Z"),
        env,
      );
      expect(novRes.status).toBe(200);
      const novBody = (await novRes.json()) as {
        records: MarketRecord[];
        meta: { db_fallback: boolean; has_fixture_data: boolean };
      };
      expect(novBody.meta.db_fallback).toBe(true);
      expect(novBody.meta.has_fixture_data).toBe(true);
      expect(novBody.records.length).toBeGreaterThanOrEqual(3);
      for (const r of novBody.records) {
        MarketRecord.parse(r);
        expect(r.observed_at.startsWith("2026-11-")).toBe(true);
      }
    },
  );

  it("verifies Standard Webhooks HMAC-SHA256 signatures and rejects tampered or stale payloads", async () => {
    const rawBody = JSON.stringify({
      id: "evt_11223344556677889900aabbccddeeff",
      type: "monitor.page.changed",
      created_at: "2026-12-03T13:30:00.000Z",
      data: { monitor_id: "mon_abc123" },
      metadata: null,
    });
    const nowUnix = 1796297400;
    const validSig = await signKeenableWebhookForTest({
      rawBody,
      webhookId: "evt_11223344556677889900aabbccddeeff",
      timestampSeconds: nowUnix,
      secret: TEST_WEBHOOK_SECRET,
    });

    const okHeaders = new Headers({
      "webhook-id": "evt_11223344556677889900aabbccddeeff",
      "webhook-timestamp": String(nowUnix),
      "webhook-signature": `v1,invalidprefix ${validSig}`,
    });
    expect(
      await verifyKeenableWebhookSignature({
        rawBody,
        headers: okHeaders,
        secret: TEST_WEBHOOK_SECRET,
        nowUnixSeconds: nowUnix + 30,
      }),
    ).toBe(true);

    // Tampered body must fail verification.
    expect(
      await verifyKeenableWebhookSignature({
        rawBody: `${rawBody} `,
        headers: okHeaders,
        secret: TEST_WEBHOOK_SECRET,
        nowUnixSeconds: nowUnix + 30,
      }),
    ).toBe(false);

    // Replay older than 5 minutes must fail verification.
    expect(
      await verifyKeenableWebhookSignature({
        rawBody,
        headers: okHeaders,
        secret: TEST_WEBHOOK_SECRET,
        nowUnixSeconds: nowUnix + 301,
      }),
    ).toBe(false);
  });

  it("supports dashboard trigger -> Keenable page monitor creation -> trigger() -> idempotent webhook", async () => {
    const { db, store } = createMemoryMarketD1(true);
    const calls: Array<{ url: string; method: string }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? "GET";
      calls.push({ url, method });

      if (url === "https://api.keenable.ai/v1/monitors" && method === "GET") {
        return Response.json({ data: [] });
      }
      if (url === "https://api.keenable.ai/v1/monitors" && method === "POST") {
        return Response.json(
          {
            id: "mon_demo99",
            name: "NovaPulse AI controlled pricing monitor",
            type: "page",
            status: "active",
            page: { url: "https://market.example/demo-competitor/pricing" },
            search: null,
            webhook: {
              url: "https://market.example/api/webhooks/keenable",
              events: ["monitor.page.changed"],
              secret: TEST_WEBHOOK_SECRET,
            },
            created_at: "2026-12-03T13:30:00Z",
            updated_at: "2026-12-03T13:30:00Z",
          },
          { status: 201 },
        );
      }
      if (url === "https://api.keenable.ai/v1/monitors/mon_demo99/trigger" && method === "POST") {
        return Response.json({
          id: "mrun_live77",
          monitor_id: "mon_demo99",
          status: "queued",
          results: [],
          output: null,
          changes: null,
          error: null,
          created_at: "2026-12-03T13:31:00Z",
          started_at: null,
          ended_at: null,
        });
      }
      throw new Error(`Unexpected fetch in test: ${method} ${url}`);
    };

    const handler = createMarketHandler({ fetchFn: mockFetch });
    const env: Env = { DB: db, KEENABLE_API_KEY: "keen_test_key_do_not_log" };

    // 1st click from Dashboard: updates controlled pricing page to 220 cents & creates baseline monitor.
    const trig1 = await handler.fetch(
      new Request("https://market.example/api/monitors/trigger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ price_cents: 220 }),
      }),
      env,
    );
    expect(trig1.status).toBe(200);
    const trig1Json = (await trig1.json()) as {
      mode: string;
      monitor: Record<string, unknown>;
      demo_competitor: DemoCompetitorState;
    };
    expect(trig1Json.mode).toBe("keenable_live");
    expect(trig1Json.demo_competitor.price_cents).toBe(220);
    // Secret must be persisted internally in D1 but never leaked in public API JSON.
    expect(trig1Json.monitor.has_webhook_secret).toBe(true);
    expect("webhook_secret" in trig1Json.monitor).toBe(false);

    // Controlled HTML pricing page reflects the new 2.20 EUR price and discloses demo ownership.
    const pageRes = await handler.fetch(new Request("https://market.example/demo-competitor/pricing"), env);
    const pageHtml = await pageRes.text();
    expect(pageHtml).toContain("Controlled Demo Page");
    expect(pageHtml).toContain("2.20 EUR");

    // 2nd click from Dashboard: reuses active monitor and calls POST /v1/monitors/mon_demo99/trigger.
    const trig2 = await handler.fetch(
      new Request("https://market.example/api/monitors/trigger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ price_cents: 195 }),
      }),
      env,
    );
    const trig2Json = (await trig2.json()) as { run_id: string; run_status: string };
    expect(trig2Json.run_id).toBe("mrun_live77");
    expect(trig2Json.run_status).toBe("queued");
    expect(calls.some((c) => c.url.endsWith("/v1/monitors/mon_demo99/trigger"))).toBe(true);

    // Keenable delivers signed `monitor.page.changed` webhook (verified using monitor's stored secret!).
    const nowUnix = Math.floor(Date.now() / 1000);
    const eventPayload = JSON.stringify({
      id: "evt_abcdef1234567890abcdef1234567890",
      type: "monitor.page.changed",
      created_at: new Date(nowUnix * 1000).toISOString(),
      data: {
        monitor_id: "mon_demo99",
        page: {
          url: "https://market.example/demo-competitor/pricing",
          title: "NovaPulse AI — API Pricing",
          version: 2,
          source: "live",
          summary: "Turbo Flash Credit Pack dropped to 1.95 EUR per 100 images.",
          items: ["Turbo Flash Credit Pack: 1.95 EUR / 100 images"],
          change: {
            previous_at: "2026-12-03T13:30:00Z",
            ratio: 0.12,
            added: ["1.95 EUR"],
            removed: ["2.20 EUR"],
          },
        },
        run: {
          id: "mrun_live77",
          monitor_id: "mon_demo99",
          status: "completed",
          results: [],
          output: {
            structured: {
              currency: "EUR",
              headline_summary: "100-image credit pack cut to 1.95 EUR.",
              plans: [{ name: "Turbo Flash Credit Pack", price_amount: 1.95, unit: "100 images" }],
            },
            text: null,
            fresh: true,
            error: null,
          },
          changes: {
            changed: true,
            notified: true,
            baseline: false,
            version: 2,
            source: "live",
            summary: "Turbo Flash Credit Pack dropped to 1.95 EUR per 100 images.",
            items: ["Turbo Flash Credit Pack: 1.95 EUR / 100 images"],
            diff: null,
          },
          error: null,
          created_at: new Date(nowUnix * 1000).toISOString(),
          started_at: new Date(nowUnix * 1000).toISOString(),
          ended_at: new Date(nowUnix * 1000).toISOString(),
        },
      },
      metadata: { competitor_id: "cmp_novapulse" },
    });

    const sig = await signKeenableWebhookForTest({
      rawBody: eventPayload,
      webhookId: "evt_abcdef1234567890abcdef1234567890",
      timestampSeconds: nowUnix,
      secret: TEST_WEBHOOK_SECRET,
    });

    const whRes1 = await handler.fetch(
      new Request("https://market.example/api/webhooks/keenable", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "webhook-id": "evt_abcdef1234567890abcdef1234567890",
          "webhook-timestamp": String(nowUnix),
          "webhook-signature": sig,
        },
        body: eventPayload,
      }),
      env,
    );
    expect(whRes1.status).toBe(200);
    const whBody1 = (await whRes1.json()) as {
      ok: boolean;
      duplicate: boolean;
      record_id: string;
    };
    expect(whBody1.ok).toBe(true);
    expect(whBody1.duplicate).toBe(false);
    expect(whBody1.record_id).toMatch(/^mkt_[A-Za-z0-9]+$/);

    const insertedRow = store.records.find((r) => r.id === whBody1.record_id);
    expect(insertedRow?.source).toBe("keenable_monitor");
    const parsedData = JSON.parse(String(insertedRow?.data_json));
    expect(parsedData.plans[0].price_cents).toBe(195);

    // Retry with same webhook-id must be idempotent.
    const recordsCountBeforeRetry = store.records.length;
    const whRes2 = await handler.fetch(
      new Request("https://market.example/api/webhooks/keenable", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "webhook-id": "evt_abcdef1234567890abcdef1234567890",
          "webhook-timestamp": String(nowUnix),
          "webhook-signature": sig,
        },
        body: eventPayload,
      }),
      env,
    );
    const whBody2 = (await whRes2.json()) as { duplicate: boolean; record_id: string };
    expect(whBody2.duplicate).toBe(true);
    expect(whBody2.record_id).toBe(whBody1.record_id);
    expect(store.records.length).toBe(recordsCountBeforeRetry);
  });

  it.runIf(LUMENFRAME)(
    "syncs Keenable Fetch + Search records and handles 403 Time Machine gracefully",
    async () => {
      const { db, store } = createMemoryMarketD1(true);
      const mockFetch: typeof fetch = async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith("/v1/fetch")) {
          return Response.json({
            results: [
              {
                url: "https://fal.ai/pricing",
                title: "fal.ai Pricing",
                structured: {
                  currency: "USD",
                  headline_summary: "FLUX.1 [pro] API costs $0.05 per image.",
                  plans: [{ name: "FLUX.1 [pro]", price_amount: 0.05, unit: "image" }],
                },
              },
            ],
          });
        }
        if (url.endsWith("/v1/search")) {
          return Response.json({
            query: "fal.ai pricing",
            results: [
              {
                title: "Recraft V3 launches new image API",
                url: "https://www.recraft.ai/blog/recraft-v3",
                snippet: "Recraft V3 tops public benchmarks and launches API pricing at $0.04 per image.",
                published_at: "2026-11-03T10:00:00Z",
              },
            ],
          });
        }
        if (url.endsWith("/v1/time-machine/fetch")) {
          return Response.json(
            {
              error: "Feature not enabled",
              code: "time_machine_not_enabled",
              message: "Time Machine is not enabled for your organization.",
            },
            { status: 403, headers: { "x-request-id": "req_tm403" } },
          );
        }
        throw new Error(`Unexpected URL in sync test: ${url}`);
      };

      const handler = createMarketHandler({ fetchFn: mockFetch });
      const env: Env = { DB: db, KEENABLE_API_KEY: "keen_test_key_do_not_log" };

      const syncRes = await handler.fetch(
        new Request("https://market.example/api/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ include_time_machine: true, include_search: true }),
        }),
        env,
      );
      expect(syncRes.status).toBe(200);
      const syncBody = (await syncRes.json()) as {
        ok: boolean;
        summary: {
          by_source: Record<string, number>;
          time_machine: { enabled: boolean; reason: string; request_id: string };
        };
      };
      expect(syncBody.ok).toBe(true);
      expect(syncBody.summary.by_source.keenable_fetch).toBe(1);
      expect(syncBody.summary.by_source.keenable_search).toBeGreaterThanOrEqual(1);
      expect(syncBody.summary.time_machine.enabled).toBe(false);
      expect(syncBody.summary.time_machine.reason).toBe("time_machine_not_enabled");
      expect(syncBody.summary.time_machine.request_id).toBe("req_tm403");

      // Live synced rows store `live_plans` (not `plans`) so calibrated dashboard map curves never shift.
      const liveFetchRow = store.records.find((r) => r.source === "keenable_fetch");
      expect(liveFetchRow).toBeDefined();
      const liveData = JSON.parse(String(liveFetchRow?.data_json));
      expect("plans" in liveData).toBe(false);
      expect(liveData.live_plans[0].price_cents).toBe(5);
    },
  );

  it("calls global fetch with unbound/globalThis receiver so Cloudflare Workers never throw Illegal invocation", async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = function (this: unknown) {
        if (this !== undefined && this !== globalThis) {
          throw new TypeError("Illegal invocation: function called with incorrect `this` reference.");
        }
        return Promise.resolve(
          Response.json({
            query: "test",
            results: [{ title: "fal.ai pricing", url: "https://fal.ai/pricing", snippet: "$0.03 per image" }],
          }),
        );
      } as typeof fetch;

      const { KeenableClient } = await import("../keenable.ts");
      const client = new KeenableClient();
      const res = await client.search({ query: "test" });
      expect(res.results.length).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it.runIf(LUMENFRAME)(
    "enriches market DB from post-simulation AgentRuns, discovers new rivals via Keenable, and returns causal insights",
    async () => {
      const { db, store } = createMemoryMarketD1(true);
      const mockFetch: typeof fetch = async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith("/v1/search")) {
          return Response.json({
            query: "Together AI AI image generation API pricing",
            results: [
              {
                title: "Together AI Pricing — FLUX Image API",
                url: "https://www.together.ai/pricing",
                snippet: "FLUX.1 schnell and pro image generation starting at $0.02 per image.",
              },
            ],
          });
        }
        if (url.endsWith("/v1/fetch")) {
          return Response.json({
            results: [
              {
                url: "https://www.together.ai/pricing",
                title: "Together AI Pricing",
                structured: {
                  currency: "USD",
                  headline_summary: "Pay-as-you-go FLUX image API at $0.02 per image.",
                  plans: [{ name: "FLUX.1 API", price_amount: 0.02, unit: "image" }],
                },
              },
            ],
          });
        }
        if (url.endsWith("/v1/time-machine/fetch")) {
          return Response.json({
            as_of: "2026-11-15T00:00:00Z",
            results: [
              {
                url: "https://www.together.ai/pricing",
                status: "ok",
                acquired_at: "2026-11-14T10:00:00Z",
                title: "Together AI Pricing (Nov)",
                content: "FLUX.1 API $0.03 per image pay as you go.",
              },
            ],
          });
        }
        throw new Error(`Unexpected URL in enrich test: ${url}`);
      };

      const handler = createMarketHandler({ fetchFn: mockFetch });
      const env: Env = { DB: db, KEENABLE_API_KEY: "keen_test_key_do_not_log" };

      const sampleRuns = [
        {
          id: "run_101",
          experiment_id: "exp_live01",
          variant_id: "var_credits390",
          agent: {
            persona_id: "indie_dev",
            persona_label: "Solo developer",
            prompt_variant: 0,
            model: "verda-qwen",
            budget_cents: 1000,
          },
          mission: "Generate 10 hero images.",
          sandbox_id: "sbx_1",
          started_at: "2026-12-04T09:00:00Z",
          ended_at: "2026-12-04T09:01:00Z",
          outcome: "bought_target",
          chosen_vendor: "LumenFrame",
          reason: "Credit pack fit my budget.",
          vendors_seen: ["LumenFrame", "fal.ai"],
          mentions_test: false,
          tokens_in: 5000,
          tokens_out: 400,
          cost_cents: 1,
          trace_url: null,
        },
        {
          id: "run_102",
          experiment_id: "exp_live01",
          variant_id: "var_sub1200",
          agent: {
            persona_id: "agency",
            persona_label: "Agency dev",
            prompt_variant: 1,
            model: "verda-qwen",
            budget_cents: 1000,
          },
          mission: "Generate 10 hero images.",
          sandbox_id: "sbx_2",
          started_at: "2026-12-04T09:00:00Z",
          ended_at: "2026-12-04T09:01:00Z",
          outcome: "bought_competitor",
          chosen_vendor: "Together AI",
          reason: "Together AI charges $0.02/image with no monthly subscription.",
          vendors_seen: ["LumenFrame", "Together AI", "fal.ai"],
          mentions_test: false,
          tokens_in: 5200,
          tokens_out: 450,
          cost_cents: 1,
          trace_url: null,
        },
        {
          id: "run_103",
          experiment_id: "exp_live01",
          variant_id: "var_sub1200",
          agent: {
            persona_id: "indie_dev",
            persona_label: "Solo developer",
            prompt_variant: 2,
            model: "verda-llama",
            budget_cents: 800,
          },
          mission: "Generate 6 hero images.",
          sandbox_id: "sbx_3",
          started_at: "2026-12-04T09:00:00Z",
          ended_at: "2026-12-04T09:01:00Z",
          outcome: "bought_competitor",
          chosen_vendor: "Together AI",
          reason: "Cheaper pay-as-you-go rate than €12/month.",
          vendors_seen: ["LumenFrame", "Together AI"],
          mentions_test: false,
          tokens_in: 4900,
          tokens_out: 390,
          cost_cents: 1,
          trace_url: null,
        },
      ];

      const res = await handler.fetch(
        new Request("https://market.example/api/enrich-from-runs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ runs: sampleRuns }),
        }),
        env,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        summary: {
          total_runs: number;
          bought_target: number;
          bought_competitor: number;
          new_competitors_discovered: number;
          new_records_written: number;
        };
        insights: Array<{
          vendor_name: string;
          discovered_now: boolean;
          chosen_count: number;
          latest_pricing: { price_cents: number; source: string } | null;
        }>;
      };

      expect(body.ok).toBe(true);
      expect(body.summary.total_runs).toBe(3);
      expect(body.summary.bought_target).toBe(1);
      expect(body.summary.bought_competitor).toBe(2);
      expect(body.summary.new_competitors_discovered).toBe(1);
      expect(body.summary.new_records_written).toBe(2);

      const together = body.insights.find((i) => i.vendor_name === "Together AI");
      expect(together?.discovered_now).toBe(true);
      expect(together?.chosen_count).toBe(2);
      expect(together?.latest_pricing?.price_cents).toBe(2);
      expect(together?.latest_pricing?.source).toBe("keenable_fetch");

      // LumenFrame (the target) must never be added to market_competitors.
      expect(store.competitors.some((c) => String(c.name).toLowerCase().includes("lumenframe"))).toBe(false);

      // GET /api/insights reflects the newly discovered swarm competitor.
      const insightsRes = await handler.fetch(new Request("https://market.example/api/insights"), env);
      expect(insightsRes.status).toBe(200);
      const insightsJson = (await insightsRes.json()) as { swarm_discovered_count: number };
      expect(insightsJson.swarm_discovered_count).toBe(1);
    },
  );
});
