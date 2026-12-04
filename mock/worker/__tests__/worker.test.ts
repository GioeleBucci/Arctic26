import { ACTIVE_PRODUCT, ActiveSitePrice, ApplyPriceResponse, Experiment, Purchase } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import { CreemClient, verifyCreemWebhookSignature } from "../creem.ts";
import worker, { type Env, handleMockRequest } from "../index.ts";

/** These tests pin the LumenFrame demo; a fork with another active profile skips them. */
const LUMENFRAME = ACTIVE_PRODUCT.slug === "lumenframe";

interface MockTableStore {
  experiments: Array<Record<string, unknown>>;
  variants: Array<Record<string, unknown>>;
  sessions: Array<Record<string, unknown>>;
  purchases: Array<Record<string, unknown>>;
  apiKeys: Array<Record<string, unknown>>;
  webhookEvents: Array<Record<string, unknown>>;
  assets: Array<Record<string, unknown>>;
  activePricing: Record<string, unknown> | null;
  pricingHistory: Array<Record<string, unknown>>;
}

function createMemoryD1(): D1Database {
  const data: MockTableStore = {
    experiments: [
      {
        id: "exp_live01",
        name: "LumenFrame competitive launch grid",
        status: "running",
        created_at: "2026-12-03T12:45:00+02:00",
        seed: 42,
        assignment: "uniform_random",
        parent_experiment_id: "exp_initial1",
        notes: "Competitive image generation variants backed by live Creem test-mode products.",
      },
    ],
    variants: [
      {
        id: "var_credits390",
        experiment_id: "exp_live01",
        label: "Credit Pack, 150 images for 3.90 EUR",
        pricing_model: "credits",
        price_cents: 390,
        currency: "EUR",
        unit: "150 images",
        units_included: 150,
        billing_period: null,
        creem_product_id: "prod_2ejwy6AlXZzhHQ7gGgncim",
      },
      {
        id: "var_sub1200",
        experiment_id: "exp_live01",
        label: "Pro Monthly, 12 EUR, 600 images",
        pricing_model: "subscription",
        price_cents: 1200,
        currency: "EUR",
        unit: "month",
        units_included: 600,
        billing_period: "month",
        creem_product_id: "prod_2ednavzmyTnKHaV1dqVJiU",
      },
      {
        id: "var_once190",
        experiment_id: "exp_live01",
        label: "Starter Pack, 60 images for 1.90 EUR",
        pricing_model: "one_time",
        price_cents: 190,
        currency: "EUR",
        unit: "60 images",
        units_included: 60,
        billing_period: null,
        creem_product_id: "prod_45v9PsQ306DxZq6q1PTvJ0",
      },
    ],
    sessions: [],
    purchases: [],
    apiKeys: [],
    webhookEvents: [],
    assets: [],
    activePricing: null,
    pricingHistory: [],
  };

  function runQuery(sql: string, params: unknown[]): unknown[] {
    const normalized = sql.replace(/\s+/g, " ").trim().toUpperCase();

    if (normalized === "SELECT 1 AS OK") {
      return [{ ok: 1 }];
    }
    if (normalized.startsWith("SELECT * FROM MOCK_EXPERIMENTS")) {
      return [...data.experiments];
    }
    if (normalized === "SELECT * FROM MOCK_VARIANTS") {
      return [...data.variants];
    }
    if (normalized.startsWith("INSERT INTO MOCK_EXPERIMENTS")) {
      const idx = data.experiments.findIndex((e) => e.id === params[0]);
      const row = {
        id: params[0],
        name: params[1],
        status: params[2],
        created_at: params[3],
        seed: params[4],
        assignment: params[5],
        parent_experiment_id: params[6],
        notes: params[7],
      };
      if (idx >= 0) data.experiments[idx] = row;
      else data.experiments.push(row);
      return [];
    }
    if (normalized.startsWith("INSERT INTO MOCK_VARIANTS")) {
      const idx = data.variants.findIndex((v) => v.id === params[0]);
      const row = {
        id: params[0],
        experiment_id: params[1],
        label: params[2],
        pricing_model: params[3],
        price_cents: params[4],
        currency: params[5],
        unit: params[6],
        units_included: params[7],
        billing_period: params[8],
        creem_product_id: params[9],
      };
      if (idx >= 0) data.variants[idx] = row;
      else data.variants.push(row);
      return [];
    }
    if (normalized.startsWith("SELECT * FROM MOCK_VARIANTS WHERE ID = ?")) {
      return data.variants.filter((v) => v.id === params[0]);
    }
    if (normalized.startsWith("SELECT * FROM MOCK_VARIANTS WHERE CREEM_PRODUCT_ID = ?")) {
      return data.variants.filter((v) => v.creem_product_id === params[0]);
    }
    if (normalized.startsWith("SELECT V.* FROM MOCK_VARIANTS V")) {
      return data.variants.slice(0, 1);
    }
    if (normalized.startsWith("INSERT INTO MOCK_SESSIONS")) {
      data.sessions.push({
        token: params[0],
        experiment_id: params[1],
        variant_id: params[2],
        run_id: params[3],
        created_at: params[4],
      });
      return [];
    }
    if (normalized.startsWith("SELECT * FROM MOCK_SESSIONS WHERE TOKEN = ?")) {
      return data.sessions.filter((s) => s.token === params[0]);
    }
    if (normalized.startsWith("INSERT INTO MOCK_PURCHASES")) {
      const verified = normalized.includes("VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1,")
        ? 1
        : Number(params[10]);
      const createdAt = normalized.includes("VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1,")
        ? params[10]
        : params[11];
      const paidAt = normalized.includes("VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1,")
        ? params[11]
        : params[12];
      const unitsUsed = normalized.includes("VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1,")
        ? 0
        : Number(params[13]);
      data.purchases.push({
        id: params[0],
        experiment_id: params[1],
        variant_id: params[2],
        run_id: params[3],
        creem_checkout_id: params[4],
        creem_order_id: params[5],
        creem_customer_id: params[6],
        amount_cents: params[7],
        currency: params[8],
        status: params[9],
        verified,
        created_at: createdAt,
        paid_at: paidAt,
        units_used: unitsUsed,
      });
      return [];
    }
    if (normalized.startsWith("UPDATE MOCK_PURCHASES SET STATUS = 'PAID', VERIFIED = 0")) {
      for (const p of data.purchases) {
        if (p.id === params[1]) {
          p.status = "paid";
          p.verified = 0;
          p.paid_at = params[0];
        }
      }
      return [];
    }
    if (normalized.startsWith("UPDATE MOCK_PURCHASES SET CREEM_CHECKOUT_ID = ?, CREEM_ORDER_ID = ?")) {
      for (const p of data.purchases) {
        if (p.id === params[7]) {
          p.creem_checkout_id = params[0];
          p.creem_order_id = params[1];
          p.creem_customer_id = params[2];
          p.amount_cents = params[3];
          p.currency = params[4];
          p.status = params[5];
          p.verified = 1;
          p.paid_at = params[6];
        }
      }
      return [];
    }
    if (normalized.startsWith("UPDATE MOCK_PURCHASES SET UNITS_USED = ? WHERE ID = ?")) {
      for (const p of data.purchases) {
        if (p.id === params[1]) {
          p.units_used = params[0];
        }
      }
      return [];
    }
    if (normalized.startsWith("SELECT * FROM MOCK_PURCHASES WHERE ID = ?")) {
      return data.purchases.filter((p) => p.id === params[0]);
    }
    if (normalized.startsWith("SELECT * FROM MOCK_PURCHASES WHERE CREEM_CHECKOUT_ID = ?")) {
      return data.purchases.filter((p) => p.creem_checkout_id === params[0]);
    }
    if (normalized.startsWith("SELECT * FROM MOCK_PURCHASES")) {
      let rows = [...data.purchases];
      if (normalized.includes("VERIFIED = 1")) {
        rows = rows.filter((p) => p.verified === 1);
      }
      return rows;
    }
    if (normalized.startsWith("SELECT EVENT_ID FROM MOCK_WEBHOOK_EVENTS")) {
      return data.webhookEvents.filter((e) => e.event_id === params[0]);
    }
    if (normalized.startsWith("INSERT OR IGNORE INTO MOCK_WEBHOOK_EVENTS")) {
      if (!data.webhookEvents.some((e) => e.event_id === params[0])) {
        data.webhookEvents.push({ event_id: params[0], event_type: params[1], received_at: params[2] });
      }
      return [];
    }
    if (normalized.startsWith("SELECT * FROM MOCK_API_KEYS WHERE PURCHASE_ID = ?")) {
      return data.apiKeys.filter((k) => k.purchase_id === params[0]);
    }
    if (normalized.startsWith("SELECT * FROM MOCK_API_KEYS WHERE API_KEY = ?")) {
      return data.apiKeys.filter((k) => k.api_key === params[0]);
    }
    if (normalized.startsWith("SELECT * FROM MOCK_API_KEYS WHERE SESSION_TOKEN = ?")) {
      return data.apiKeys.filter((k) => k.session_token === params[0]);
    }
    if (normalized.startsWith("INSERT INTO MOCK_API_KEYS")) {
      data.apiKeys.push({
        api_key: params[0],
        purchase_id: params[1],
        session_token: params[2],
        experiment_id: params[3],
        variant_id: params[4],
        units_total: params[5],
        units_used: params[6],
        created_at: params[7],
      });
      return [];
    }
    if (normalized.startsWith("UPDATE MOCK_API_KEYS SET UNITS_USED = ? WHERE API_KEY = ?")) {
      for (const k of data.apiKeys) {
        if (k.api_key === params[1]) {
          k.units_used = params[0];
        }
      }
      return [];
    }
    if (normalized.startsWith("INSERT INTO MOCK_ASSETS")) {
      data.assets.push({
        id: params[0],
        purchase_id: params[1],
        prompt: params[2],
        width: params[3],
        height: params[4],
        style: params[5],
        mime_type: params[6],
        content_base64: params[7],
        provider: params[8],
        created_at: params[9],
      });
      return [];
    }
    if (normalized.startsWith("SELECT * FROM MOCK_ASSETS WHERE ID = ?")) {
      return data.assets.filter((a) => a.id === params[0]);
    }
    if (normalized.startsWith("SELECT * FROM MOCK_ACTIVE_PRICING WHERE ID = ?")) {
      return data.activePricing && data.activePricing.id === params[0] ? [data.activePricing] : [];
    }
    if (normalized.startsWith("INSERT INTO MOCK_ACTIVE_PRICING")) {
      data.activePricing = {
        id: params[0],
        experiment_id: params[1],
        variant_id: params[2],
        creem_product_id: params[3],
        updated_by: params[4],
        decision_rationale: params[5],
        updated_at: params[6],
        dynamic: params[7] ?? 0,
      };
      return [];
    }
    if (normalized.startsWith("INSERT INTO MOCK_PRICING_HISTORY")) {
      data.pricingHistory.unshift({
        id: params[0],
        previous_variant_id: params[1],
        new_variant_id: params[2],
        previous_price_cents: params[3],
        new_price_cents: params[4],
        previous_pricing_model: params[5],
        new_pricing_model: params[6],
        previous_creem_product_id: params[7],
        new_creem_product_id: params[8],
        creem_action: params[9],
        updated_by: params[10],
        rationale: params[11],
        applied_at: params[12],
      });
      return [];
    }
    if (normalized.startsWith("SELECT * FROM MOCK_PRICING_HISTORY")) {
      const limit = typeof params[0] === "number" ? params[0] : 12;
      return data.pricingHistory.slice(0, limit);
    }
    throw new Error(`Unhandled SQL in memory D1 test mock: ${sql}`);
  }

  function makeStatement(sql: string, params: unknown[] = []): D1PreparedStatement {
    return {
      bind(...bound: unknown[]) {
        return makeStatement(sql, bound);
      },
      async first<T = unknown>() {
        const rows = runQuery(sql, params);
        return (rows[0] ?? null) as T | null;
      },
      async all<T = unknown>() {
        return {
          results: runQuery(sql, params) as T[],
          success: true,
          meta: {} as D1Meta,
        };
      },
      async run() {
        runQuery(sql, params);
        return {
          results: [],
          success: true,
          meta: {} as D1Meta,
        };
      },
      async raw() {
        return [];
      },
    } as unknown as D1PreparedStatement;
  }

  return {
    prepare(sql: string) {
      return makeStatement(sql);
    },
  } as unknown as D1Database;
}

async function signHmacHex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return Array.from(sig)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: createMemoryD1(),
    CREEM_API_URL: "https://test-api.creem.io",
    CREEM_WEBHOOK_SECRET: "whsec_unit_secret_123",
    ...overrides,
  };
}

describe("Creem webhook signature verification (Web Crypto)", () => {
  it("accepts a valid HMAC-SHA256 hex signature and rejects tampered bodies", async () => {
    const secret = "whsec_example_secret";
    const body = JSON.stringify({ id: "evt_1", eventType: "checkout.completed" });
    const sig = await signHmacHex(secret, body);

    expect(await verifyCreemWebhookSignature(body, sig, secret)).toBe(true);
    expect(await verifyCreemWebhookSignature(`${body} `, sig, secret)).toBe(false);
    expect(await verifyCreemWebhookSignature(body, "deadbeef", secret)).toBe(false);
    expect(await verifyCreemWebhookSignature(body, null, secret)).toBe(false);
  });
});

describe("LumenFrame Cloudflare Worker", () => {
  it("responds to /api/health with ok:true and db:true", async () => {
    const env = makeEnv();
    const res = await worker.fetch(new Request("https://generative.derewah.workers.dev/api/health"), env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; db: boolean };
    expect(body.ok).toBe(true);
    expect(body.db).toBe(true);
  });

  it.runIf(LUMENFRAME)(
    "isolates variants cleanly via opaque session header and exposes zero test hints",
    async () => {
      const env = makeEnv();

      const s1Res = await worker.fetch(
        new Request("https://generative.derewah.workers.dev/api/internal/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            experiment_id: "exp_live01",
            variant_id: "var_credits390",
            run_id: "run_agent1",
          }),
        }),
        env,
      );
      expect(s1Res.status).toBe(201);
      const s1 = (await s1Res.json()) as { header_name: string; header_value: string };

      const s2Res = await worker.fetch(
        new Request("https://generative.derewah.workers.dev/api/internal/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            experiment_id: "exp_live01",
            variant_id: "var_sub1200",
            run_id: "run_agent2",
          }),
        }),
        env,
      );
      const s2 = (await s2Res.json()) as { header_name: string; header_value: string };

      const pricing1 = await (
        await worker.fetch(
          new Request("https://generative.derewah.workers.dev/pricing", {
            headers: { [s1.header_name]: s1.header_value },
          }),
          env,
        )
      ).text();
      const pricing2 = await (
        await worker.fetch(
          new Request("https://generative.derewah.workers.dev/pricing", {
            headers: { [s2.header_name]: s2.header_value },
          }),
          env,
        )
      ).text();
      const llms1 = await (
        await worker.fetch(
          new Request("https://generative.derewah.workers.dev/llms.txt", {
            headers: { [s1.header_name]: s1.header_value },
          }),
          env,
        )
      ).text();

      const home1 = await (
        await worker.fetch(
          new Request("https://generative.derewah.workers.dev/", {
            headers: { [s1.header_name]: s1.header_value },
          }),
          env,
        )
      ).text();
      const docs1 = await (
        await worker.fetch(new Request("https://generative.derewah.workers.dev/docs"), env)
      ).text();

      expect(pricing1).toContain("€3.90");
      expect(pricing1).toContain("€0.026 / image");
      expect(pricing1).not.toContain("€12.00");
      expect(pricing2).toContain("€12.00");
      expect(pricing2).toContain("€0.020 / image");
      expect(pricing2).not.toContain("€3.90");
      expect(llms1).toContain("€3.90");

      const forbidden = /\b(test|demo|mock|simulation|experiment|variant|shadow market|arctic26)\b/i;
      expect(home1).not.toMatch(forbidden);
      expect(pricing1).not.toMatch(forbidden);
      expect(pricing2).not.toMatch(forbidden);
      expect(docs1).not.toMatch(forbidden);
      expect(llms1).not.toMatch(forbidden);
    },
  );

  it("verifies Creem webhook signatures, enforces idempotency, stores verified Purchase, and unlocks image API", async () => {
    const secret = "whsec_unit_secret_123";
    const env = makeEnv({ CREEM_WEBHOOK_SECRET: secret });

    const sessionRes = await worker.fetch(
      new Request("https://generative.derewah.workers.dev/api/internal/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          experiment_id: "exp_live01",
          variant_id: "var_credits390",
          run_id: "run_buyer42",
        }),
      }),
      env,
    );
    const session = (await sessionRes.json()) as {
      session_token: string;
      header_name: string;
      header_value: string;
    };

    const webhookPayload = JSON.stringify({
      id: "evt_creem001",
      eventType: "checkout.completed",
      created_at: Date.now(),
      object: {
        id: "chk_creem001",
        status: "completed",
        customer: { id: "cust_creem001" },
        order: { id: "ord_creem001", amount: 390, currency: "EUR" },
        metadata: {
          experiment_id: "exp_live01",
          variant_id: "var_credits390",
          run_id: "run_buyer42",
          session_token: session.session_token,
        },
      },
    });

    const badRes = await worker.fetch(
      new Request("https://generative.derewah.workers.dev/api/webhooks/creem", {
        method: "POST",
        headers: { "content-type": "application/json", "creem-signature": "0000" },
        body: webhookPayload,
      }),
      env,
    );
    expect(badRes.status).toBe(401);

    const validSig = await signHmacHex(secret, webhookPayload);
    const okRes = await worker.fetch(
      new Request("https://generative.derewah.workers.dev/api/webhooks/creem", {
        method: "POST",
        headers: { "content-type": "application/json", "creem-signature": validSig },
        body: webhookPayload,
      }),
      env,
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { purchase_id: string; verified: boolean };
    expect(okBody.verified).toBe(true);

    const dupRes = await worker.fetch(
      new Request("https://generative.derewah.workers.dev/api/webhooks/creem", {
        method: "POST",
        headers: { "content-type": "application/json", "creem-signature": validSig },
        body: webhookPayload,
      }),
      env,
    );
    expect(dupRes.status).toBe(200);
    const dupBody = (await dupRes.json()) as { duplicate?: boolean };
    expect(dupBody.duplicate).toBe(true);

    const purchasesRes = await worker.fetch(
      new Request("https://generative.derewah.workers.dev/api/internal/purchases?verified=true"),
      env,
    );
    const purchases = (await purchasesRes.json()) as unknown[];
    expect(purchases).toHaveLength(1);
    const parsedPurchase = Purchase.parse(purchases[0]);
    expect(parsedPurchase.verified).toBe(true);
    expect(parsedPurchase.run_id).toBe("run_buyer42");
    expect(parsedPurchase.amount_cents).toBe(390);

    const successHtml = await (
      await worker.fetch(
        new Request(`https://generative.derewah.workers.dev/success?order=${parsedPurchase.id}`, {
          headers: { [session.header_name]: session.header_value },
        }),
        env,
      )
    ).text();
    const keyMatch = /id="api-key">([^<]+)</.exec(successHtml);
    expect(keyMatch?.[1]).toBeTruthy();
    const apiKey = keyMatch?.[1] ?? "";

    const genRes = await worker.fetch(
      new Request("https://generative.derewah.workers.dev/v1/images/generate", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          prompt: "Minimalist Nordic hiking trail at dawn",
          width: 1280,
          height: 720,
        }),
      }),
      env,
    );
    expect(genRes.status).toBe(200);
    const genBody = (await genRes.json()) as { url: string; units_used: number; units_remaining: number };
    expect(genBody.units_used).toBe(1);
    expect(genBody.units_remaining).toBe(149);

    const assetRes = await worker.fetch(new Request(genBody.url), env);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("content-type")).toContain("image/svg+xml");

    const updatedPurchases = (await (
      await worker.fetch(new Request("https://generative.derewah.workers.dev/api/internal/purchases"), env)
    ).json()) as unknown[];
    expect(Purchase.parse(updatedPurchases[0]).units_used).toBe(1);
  });

  it("marks offline fallback purchases as verified: false", async () => {
    const env = makeEnv();
    const res = await worker.fetch(
      new Request("https://generative.derewah.workers.dev/api/checkout", { method: "POST" }),
      env,
    );
    expect(res.status).toBe(200);

    const purchases = (await (
      await worker.fetch(new Request("https://generative.derewah.workers.dev/api/internal/purchases"), env)
    ).json()) as unknown[];
    expect(purchases).toHaveLength(1);
    const p = Purchase.parse(purchases[0]);
    expect(p.verified).toBe(false);
    expect(p.status).toBe("paid");
  });

  it.runIf(LUMENFRAME)(
    "documents an agent-ready checkout and serves order status with the API key once paid",
    async () => {
      const env = makeEnv();
      const llms = await (
        await worker.fetch(new Request("https://generative.derewah.workers.dev/llms.txt"), env)
      ).text();
      expect(llms).toContain("## Agent-Ready Checkout (Creem)");
      expect(llms).toContain("/api/orders/{order_id}");

      const checkout = (await (
        await worker.fetch(
          new Request("https://generative.derewah.workers.dev/api/checkout", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ customer_email: "buyer@example.com" }),
          }),
          env,
        )
      ).json()) as { order_id: string; order_status_url: string };
      expect(checkout.order_status_url).toBe(
        `https://generative.derewah.workers.dev/api/orders/${encodeURIComponent(checkout.order_id)}`,
      );

      const order = (await (await worker.fetch(new Request(checkout.order_status_url), env)).json()) as {
        status: string;
        api_key: string | null;
      };
      expect(order.status).toBe("paid");
      expect(order.api_key).toBeTruthy();

      const missing = await worker.fetch(
        new Request("https://generative.derewah.workers.dev/api/orders/pur_nope"),
        env,
      );
      expect(missing.status).toBe(404);
    },
  );

  it.runIf(LUMENFRAME)(
    "dynamically generates multi-model price-grid experiments for swarms and serves every variant",
    async () => {
      const env = makeEnv();
      const genRes = await worker.fetch(
        new Request("https://generative.derewah.workers.dev/api/internal/experiments/generate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: "Swarm Round 2 Matrix",
            seed: 202,
            parent_experiment_id: "exp_live01",
            currency: "EUR",
            models: ["one_time", "credits", "subscription", "usage"],
            price_points_cents: [190, 490],
          }),
        }),
        env,
      );
      expect(genRes.status).toBe(201);
      const created = Experiment.parse(await genRes.json());
      expect(created.variants).toHaveLength(8);
      expect(created.parent_experiment_id).toBe("exp_live01");

      // Pick a generated usage variant at €4.90 and verify session rendering
      const usageVar = created.variants.find((v) => v.pricing_model === "usage" && v.price_cents === 490);
      expect(usageVar).toBeDefined();

      const sessRes = await worker.fetch(
        new Request("https://generative.derewah.workers.dev/api/internal/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            experiment_id: created.id,
            variant_id: usageVar?.id,
            run_id: "run_swarm99",
          }),
        }),
        env,
      );
      expect(sessRes.status).toBe(201);
      const sess = (await sessRes.json()) as { header_name: string; header_value: string };

      const pricingHtml = await (
        await worker.fetch(
          new Request("https://generative.derewah.workers.dev/pricing", {
            headers: { [sess.header_name]: sess.header_value },
          }),
          env,
        )
      ).text();
      expect(pricingHtml).toContain("€4.90");
      expect(pricingHtml).toContain("Pay-As-You-Go Meter");
    },
  );

  it("enforces Creem test mode strictly and rejects production URLs or keys", () => {
    expect(() => new CreemClient("https://api.creem.io", "creem_test_abc")).toThrow();
    expect(() => new CreemClient("https://test-api.creem.io", "creem_live_abc")).toThrow();
    expect(new CreemClient("https://test-api.creem.io", "creem_test_abc").isConfigured).toBe(true);
  });

  it("resolves swarm direct X-Pricing-Variant and X-Run-Id headers on pricing and checkout", async () => {
    const env = makeEnv();
    const pricingHtml = await (
      await worker.fetch(
        new Request("https://generative.derewah.workers.dev/pricing", {
          headers: {
            "X-Pricing-Variant": "var_once190",
            "X-Run-Id": "run_boat77",
          },
        }),
        env,
      )
    ).text();
    expect(pricingHtml).toContain("€1.90");
    expect(pricingHtml).not.toContain("€3.90");

    const chkRes = await worker.fetch(
      new Request("https://generative.derewah.workers.dev/api/checkout", {
        method: "POST",
        headers: {
          "X-Pricing-Variant": "var_once190",
          "X-Run-Id": "run_boat77",
        },
      }),
      env,
    );
    expect(chkRes.status).toBe(200);

    const purchases = (await (
      await worker.fetch(new Request("https://generative.derewah.workers.dev/api/internal/purchases"), env)
    ).json()) as unknown[];
    const p = Purchase.parse(purchases[0]);
    expect(p.variant_id).toBe("var_once190");
    expect(p.run_id).toBe("run_boat77");
    expect(p.amount_cents).toBe(190);
  });

  it.runIf(LUMENFRAME)(
    "reads active Creem price and applies DeepSeek pricing updates live to Creem and LumenFrame pages",
    async () => {
      const creemCalls: Array<{ method: string; url: string; body: string | null }> = [];
      const mockCreemFetch: typeof fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const method = (init?.method ?? "GET").toUpperCase();
        const body = typeof init?.body === "string" ? init.body : null;
        creemCalls.push({ method, url, body });

        if (method === "GET" && url.includes("/v1/products/search")) {
          return Response.json({
            items: [
              {
                id: "prod_2ejwy6AlXZzhHQ7gGgncim",
                name: "LumenFrame - 150 images Credit Pack",
                price: 390,
                currency: "EUR",
                billing_type: "onetime",
                billing_period: null,
                status: "active",
                description: "Includes 150 high-resolution API generations.",
              },
            ],
          });
        }

        if (method === "PATCH" && url.includes("/v1/products/prod_2ejwy6AlXZzhHQ7gGgncim")) {
          // Simulate Creem rejecting PATCH when switching billing_type -> triggers POST /v1/products fallback.
          return new Response("billing_type immutable", { status: 400 });
        }

        if (method === "POST" && url.endsWith("/v1/products")) {
          const parsed = body ? (JSON.parse(body) as Record<string, unknown>) : {};
          return Response.json({
            id: "prod_new_usage_320",
            name: parsed.name,
            price: parsed.price,
            currency: parsed.currency,
            billing_type: parsed.billing_type,
            billing_period: parsed.billing_period ?? null,
            status: "active",
            description: parsed.description,
          });
        }

        return new Response("not found", { status: 404 });
      };

      const env = makeEnv({ CREEM_API_KEY: "creem_test_unit_key" });

      // 1. Hook GET /api/internal/creem/active-price reads D1 + live Creem test store.
      const activeRes = await handleMockRequest(
        new Request("https://generative.derewah.workers.dev/api/internal/creem/active-price"),
        env,
        mockCreemFetch,
      );
      expect(activeRes.status).toBe(200);
      const activeData = ActiveSitePrice.parse(await activeRes.json());
      expect(activeData.active_variant.id).toBe("var_credits390");
      expect(activeData.active_variant.price_cents).toBe(390);
      expect(activeData.creem_configured).toBe(true);
      expect(activeData.creem_active_product?.id).toBe("prod_2ejwy6AlXZzhHQ7gGgncim");
      expect(activeData.creem_products).toHaveLength(1);

      // 2. Hook POST /api/internal/creem/apply-price updates Creem (PATCH -> POST fallback) & LumenFrame D1.
      const applyRes = await handleMockRequest(
        new Request("https://generative.derewah.workers.dev/api/internal/creem/apply-price", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            pricing_model: "usage",
            price_cents: 320,
            currency: "EUR",
            units_included: 120,
            unit: "120 metered images",
            billing_period: null,
            rationale: "Swarm preferred usage pricing after fal.ai cut to €0.03/img.",
            updated_by: "verda:deepseek-4-1-flash-1017",
            creem_strategy: "auto",
            dynamic: true,
          }),
        }),
        env,
        mockCreemFetch,
      );
      expect(applyRes.status).toBe(200);
      const applied = ApplyPriceResponse.parse(await applyRes.json());
      expect(applied.creem_action).toBe("created");
      expect(applied.active_variant.price_cents).toBe(320);
      expect(applied.active_variant.pricing_model).toBe("usage");
      expect(applied.active_variant.creem_product_id).toBe("prod_new_usage_320");
      expect(creemCalls.some((c) => c.method === "PATCH")).toBe(true);
      expect(creemCalls.some((c) => c.method === "POST" && c.url.endsWith("/v1/products"))).toBe(true);

      // 3. LumenFrame public /pricing & /llms.txt immediately reflect the newly applied active price!
      const livePricingHtml = await (
        await handleMockRequest(
          new Request("https://generative.derewah.workers.dev/pricing"),
          env,
          mockCreemFetch,
        )
      ).text();
      expect(livePricingHtml).toContain("€3.20");
      expect(livePricingHtml).toContain("Pay-As-You-Go Meter");
      expect(livePricingHtml).not.toContain("€3.90");
      expect(livePricingHtml).toContain("Dynamic price");
      expect(livePricingHtml).toMatch(/class="dyn-value num">€0\.\d{3}</);

      // 4. History endpoint returns the audit record.
      const histRes = await handleMockRequest(
        new Request("https://generative.derewah.workers.dev/api/internal/creem/history"),
        env,
        mockCreemFetch,
      );
      expect(histRes.status).toBe(200);
      const histJson = (await histRes.json()) as { history: Array<{ id: string; new_price_cents: number }> };
      expect(histJson.history).toHaveLength(1);
      expect(histJson.history[0]?.id).toBe(applied.history_id);
      expect(histJson.history[0]?.new_price_cents).toBe(320);
    },
  );
});

describe("Pricing admin and dynamic price", () => {
  const site = "https://generative.derewah.workers.dev";

  it("sets a plain price by hand on /admin, and shows a price set by Calibre as dynamic", async () => {
    const env = makeEnv();
    const page = await handleMockRequest(new Request(`${site}/admin`), env);
    expect(page.status).toBe(200);
    const adminHtml = await page.text();
    expect(adminHtml).toContain("Price per image");
    expect(adminHtml).toContain('content="noindex, nofollow"');

    expect(adminHtml).toContain("Monthly Subscription");
    expect(adminHtml).toContain("Publish price");
    const form = new FormData();
    form.set("plan", "per_image");
    form.set("price_per_image_per_image", "0.031");
    form.set("units_per_image", "100");
    const saved = await handleMockRequest(new Request(`${site}/admin`, { method: "POST", body: form }), env);
    expect(saved.status).toBe(303);
    expect(saved.headers.get("location")).toBe(`${site}/admin?saved=1`);

    const byHand = await (await handleMockRequest(new Request(`${site}/pricing`), env)).text();
    expect(byHand).toContain('class="plain-rate-value num">€0.031<');
    expect(byHand).not.toContain("Dynamic price");

    const calibrated = await handleMockRequest(
      new Request(`${site}/api/internal/creem/apply-price`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          pricing_model: "credits",
          price_cents: 250,
          currency: "EUR",
          units_included: 100,
          rationale: "Calibrated by a swarm run.",
          updated_by: "calibre",
          dynamic: true,
        }),
      }),
      env,
    );
    expect(calibrated.status).toBe(200);
    const dynamicHtml = await (await handleMockRequest(new Request(`${site}/pricing`), env)).text();
    expect(dynamicHtml).toContain("Dynamic price");
    expect(dynamicHtml).toContain('class="dyn-value num">€0.025<');
    expect(await (await handleMockRequest(new Request(`${site}/admin`), env)).text()).toContain(
      "Dynamic: set automatically from the latest pricing run.",
    );
  });

  it("sets a dynamic price by hand on /admin when the dynamic checkbox is ticked", async () => {
    const env = makeEnv();
    const initial = await (await handleMockRequest(new Request(`${site}/admin`), env)).text();
    expect(initial).toContain('type="checkbox" name="dynamic" value="1"');

    const form = new FormData();
    form.set("plan", "per_image");
    form.set("price_per_image_per_image", "0.029");
    form.set("units_per_image", "100");
    form.set("dynamic", "1");
    const saved = await handleMockRequest(new Request(`${site}/admin`, { method: "POST", body: form }), env);
    expect(saved.status).toBe(303);
    expect(saved.headers.get("location")).toBe(`${site}/admin?saved=1`);

    const pricingHtml = await (await handleMockRequest(new Request(`${site}/pricing`), env)).text();
    expect(pricingHtml).toContain("Dynamic price");
    expect(pricingHtml).toContain('class="dyn-value num">€0.029<');

    const adminAfter = await (await handleMockRequest(new Request(`${site}/admin`), env)).text();
    expect(adminAfter).toContain('name="dynamic" value="1" checked');
    expect(adminAfter).toContain("Dynamic: set on this page.");
  });

  it("rejects a pack that would cost less than 1.00", async () => {
    const env = makeEnv();
    const form = new FormData();
    form.set("plan", "per_image");
    form.set("price_per_image_per_image", "0.002");
    form.set("units_per_image", "10");
    const res = await handleMockRequest(new Request(`${site}/admin`, { method: "POST", body: form }), env);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/admin?error=");
  });
});
