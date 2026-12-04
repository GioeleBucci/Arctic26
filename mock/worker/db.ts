import { Experiment, PricingChangeRecord, Purchase, type Variant } from "@arctic/contracts";

export interface ActivePricingRow {
  id: string;
  experiment_id: string;
  variant_id: string;
  creem_product_id: string | null;
  updated_by: string;
  decision_rationale: string;
  updated_at: string;
  /** 1 when Calibre set this price from a swarm run; 0 when it was set by hand on /admin. */
  dynamic?: number | null;
}

interface PricingHistoryDbRow {
  id: string;
  previous_variant_id: string | null;
  new_variant_id: string;
  previous_price_cents: number | null;
  new_price_cents: number;
  previous_pricing_model: string | null;
  new_pricing_model: string;
  previous_creem_product_id: string | null;
  new_creem_product_id: string | null;
  creem_action: string;
  updated_by: string;
  rationale: string;
  applied_at: string;
}

export interface SessionRow {
  token: string;
  experiment_id: string;
  variant_id: string;
  run_id: string | null;
  created_at: string;
}

export interface ApiKeyRow {
  api_key: string;
  purchase_id: string;
  session_token: string | null;
  experiment_id: string;
  variant_id: string;
  units_total: number | null;
  units_used: number;
  created_at: string;
}

export interface AssetRow {
  id: string;
  purchase_id: string;
  prompt: string;
  width: number;
  height: number;
  style: string;
  mime_type: string;
  content_base64: string;
  provider: string;
  created_at: string;
}

interface PurchaseDbRow {
  id: string;
  experiment_id: string;
  variant_id: string;
  run_id: string | null;
  creem_checkout_id: string;
  creem_order_id: string | null;
  creem_customer_id: string | null;
  amount_cents: number;
  currency: string;
  status: string;
  verified: number;
  created_at: string;
  paid_at: string | null;
  units_used: number;
}

interface ExperimentDbRow {
  id: string;
  name: string;
  status: string;
  created_at: string;
  seed: number;
  assignment: string;
  parent_experiment_id: string | null;
  notes: string;
}

interface VariantDbRow {
  id: string;
  experiment_id: string;
  label: string;
  pricing_model: string;
  price_cents: number;
  currency: string;
  unit: string;
  units_included: number | null;
  billing_period: string | null;
  creem_product_id: string | null;
}

export function randomHex(bytesLength: number): string {
  const bytes = new Uint8Array(bytesLength);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) {
    out += b.toString(16).padStart(2, "0");
  }
  return out;
}

function rowToPurchase(row: PurchaseDbRow): Purchase {
  return Purchase.parse({
    id: row.id,
    experiment_id: row.experiment_id,
    variant_id: row.variant_id,
    run_id: row.run_id,
    creem_checkout_id: row.creem_checkout_id,
    creem_order_id: row.creem_order_id,
    creem_customer_id: row.creem_customer_id,
    amount_cents: row.amount_cents,
    currency: row.currency,
    status: row.status,
    verified: row.verified === 1,
    created_at: row.created_at,
    paid_at: row.paid_at,
    units_used: row.units_used,
  });
}

function rowToVariant(row: VariantDbRow): Variant {
  return {
    id: row.id,
    experiment_id: row.experiment_id,
    label: row.label,
    pricing_model: row.pricing_model as Variant["pricing_model"],
    price_cents: row.price_cents,
    currency: row.currency,
    unit: row.unit,
    units_included: row.units_included,
    billing_period: row.billing_period as Variant["billing_period"],
    creem_product_id: row.creem_product_id,
  };
}

export class MockRepository {
  private readonly db: D1Database;

  constructor(db: D1Database) {
    this.db = db;
  }

  async checkHealth(): Promise<boolean> {
    const row = await this.db.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    return row?.ok === 1;
  }

  async listExperiments(): Promise<Experiment[]> {
    const expRows = await this.db
      .prepare("SELECT * FROM mock_experiments ORDER BY created_at ASC")
      .all<ExperimentDbRow>();
    const varRows = await this.db.prepare("SELECT * FROM mock_variants").all<VariantDbRow>();

    const variantsByExp = new Map<string, Variant[]>();
    for (const v of varRows.results) {
      const list = variantsByExp.get(v.experiment_id) ?? [];
      list.push(rowToVariant(v));
      variantsByExp.set(v.experiment_id, list);
    }

    const result: Experiment[] = [];
    for (const exp of expRows.results) {
      const variants = variantsByExp.get(exp.id) ?? [];
      if (variants.length > 0) {
        result.push(
          Experiment.parse({
            ...exp,
            variants,
          }),
        );
      }
    }
    return result;
  }

  async upsertExperiment(experiment: Experiment): Promise<Experiment> {
    const validated = Experiment.parse(experiment);
    await this.db
      .prepare(
        `INSERT INTO mock_experiments (id, name, status, created_at, seed, assignment, parent_experiment_id, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           status = excluded.status,
           seed = excluded.seed,
           assignment = excluded.assignment,
           parent_experiment_id = excluded.parent_experiment_id,
           notes = excluded.notes`,
      )
      .bind(
        validated.id,
        validated.name,
        validated.status,
        validated.created_at,
        validated.seed,
        validated.assignment,
        validated.parent_experiment_id,
        validated.notes,
      )
      .run();

    for (const v of validated.variants) {
      await this.db
        .prepare(
          `INSERT INTO mock_variants (id, experiment_id, label, pricing_model, price_cents, currency, unit, units_included, billing_period, creem_product_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             experiment_id = excluded.experiment_id,
             label = excluded.label,
             pricing_model = excluded.pricing_model,
             price_cents = excluded.price_cents,
             currency = excluded.currency,
             unit = excluded.unit,
             units_included = excluded.units_included,
             billing_period = excluded.billing_period,
             creem_product_id = CASE
               WHEN excluded.creem_product_id IS NOT NULL THEN excluded.creem_product_id
               WHEN mock_variants.price_cents != excluded.price_cents
                 OR mock_variants.currency != excluded.currency
                 OR mock_variants.pricing_model != excluded.pricing_model
                 OR COALESCE(mock_variants.billing_period, '') != COALESCE(excluded.billing_period, '')
               THEN NULL
               ELSE mock_variants.creem_product_id
             END`,
        )
        .bind(
          v.id,
          v.experiment_id,
          v.label,
          v.pricing_model,
          v.price_cents,
          v.currency,
          v.unit,
          v.units_included,
          v.billing_period,
          v.creem_product_id,
        )
        .run();
    }

    return validated;
  }

  async setVariantCreemProductId(variantId: string, creemProductId: string): Promise<void> {
    await this.db
      .prepare("UPDATE mock_variants SET creem_product_id = ? WHERE id = ?")
      .bind(creemProductId, variantId)
      .run();
  }

  async findVariant(variantId: string): Promise<{ experimentId: string; variant: Variant } | null> {
    const row = await this.db
      .prepare("SELECT * FROM mock_variants WHERE id = ?")
      .bind(variantId)
      .first<VariantDbRow>();
    if (!row) {
      return null;
    }
    return { experimentId: row.experiment_id, variant: rowToVariant(row) };
  }

  async findVariantByCreemProductId(
    productId: string,
  ): Promise<{ experimentId: string; variant: Variant } | null> {
    const row = await this.db
      .prepare("SELECT * FROM mock_variants WHERE creem_product_id = ?")
      .bind(productId)
      .first<VariantDbRow>();
    if (!row) {
      return null;
    }
    return { experimentId: row.experiment_id, variant: rowToVariant(row) };
  }

  async getActivePricing(): Promise<ActivePricingRow | null> {
    try {
      return (
        (await this.db
          .prepare("SELECT * FROM mock_active_pricing WHERE id = ?")
          .bind("live")
          .first<ActivePricingRow>()) ?? null
      );
    } catch {
      return null;
    }
  }

  async listAllVariants(): Promise<Variant[]> {
    const rows = await this.db.prepare("SELECT * FROM mock_variants").all<VariantDbRow>();
    return rows.results.map(rowToVariant);
  }

  async listPricingHistory(limit = 12): Promise<PricingChangeRecord[]> {
    const safeLimit = Math.max(1, Math.min(50, Math.round(limit)));
    try {
      const rows = await this.db
        .prepare("SELECT * FROM mock_pricing_history ORDER BY applied_at DESC LIMIT ?")
        .bind(safeLimit)
        .all<PricingHistoryDbRow>();
      const out: PricingChangeRecord[] = [];
      for (const row of rows.results) {
        const parsed = PricingChangeRecord.safeParse(row);
        if (parsed.success) {
          out.push(parsed.data);
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  /** Persists the active live variant on LumenFrame and appends an audit entry in mock_pricing_history. */
  async applyActivePricing(input: {
    previousVariant: Variant | null;
    newVariant: Variant;
    creemAction: "patched" | "created" | "offline_fallback";
    updatedBy: string;
    rationale: string;
    appliedAt?: string;
    dynamic?: boolean;
  }): Promise<PricingChangeRecord> {
    const now = input.appliedAt ?? new Date().toISOString();
    const historyRecord = PricingChangeRecord.parse({
      id: `chg_${randomHex(8)}`,
      previous_variant_id: input.previousVariant?.id ?? null,
      new_variant_id: input.newVariant.id,
      previous_price_cents: input.previousVariant?.price_cents ?? null,
      new_price_cents: input.newVariant.price_cents,
      previous_pricing_model: input.previousVariant?.pricing_model ?? null,
      new_pricing_model: input.newVariant.pricing_model,
      previous_creem_product_id: input.previousVariant?.creem_product_id ?? null,
      new_creem_product_id: input.newVariant.creem_product_id,
      creem_action: input.creemAction,
      updated_by: input.updatedBy,
      rationale: input.rationale,
      applied_at: now,
    });

    await this.db
      .prepare(
        `INSERT INTO mock_active_pricing (
          id, experiment_id, variant_id, creem_product_id, updated_by, decision_rationale, updated_at, dynamic
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          experiment_id = excluded.experiment_id,
          variant_id = excluded.variant_id,
          creem_product_id = excluded.creem_product_id,
          updated_by = excluded.updated_by,
          decision_rationale = excluded.decision_rationale,
          updated_at = excluded.updated_at,
          dynamic = excluded.dynamic`,
      )
      .bind(
        "live",
        input.newVariant.experiment_id,
        input.newVariant.id,
        input.newVariant.creem_product_id,
        input.updatedBy,
        input.rationale,
        now,
        input.dynamic ? 1 : 0,
      )
      .run();

    await this.db
      .prepare(
        `INSERT INTO mock_pricing_history (
          id, previous_variant_id, new_variant_id, previous_price_cents, new_price_cents,
          previous_pricing_model, new_pricing_model, previous_creem_product_id, new_creem_product_id,
          creem_action, updated_by, rationale, applied_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        historyRecord.id,
        historyRecord.previous_variant_id,
        historyRecord.new_variant_id,
        historyRecord.previous_price_cents,
        historyRecord.new_price_cents,
        historyRecord.previous_pricing_model,
        historyRecord.new_pricing_model,
        historyRecord.previous_creem_product_id,
        historyRecord.new_creem_product_id,
        historyRecord.creem_action,
        historyRecord.updated_by,
        historyRecord.rationale,
        historyRecord.applied_at,
      )
      .run();

    return historyRecord;
  }

  async getDefaultVariant(
    preferredVariantId: string | null,
  ): Promise<{ experimentId: string; variant: Variant } | null> {
    const activeConfig = await this.getActivePricing();
    if (activeConfig) {
      const activeFound = await this.findVariant(activeConfig.variant_id);
      if (activeFound) {
        return activeFound;
      }
    }
    if (preferredVariantId) {
      const preferred = await this.findVariant(preferredVariantId);
      if (preferred) {
        return preferred;
      }
    }
    const row = await this.db
      .prepare(
        `SELECT v.* FROM mock_variants v
         INNER JOIN mock_experiments e ON e.id = v.experiment_id
         ORDER BY e.created_at DESC, v.id ASC
         LIMIT 1`,
      )
      .first<VariantDbRow>();
    if (!row) {
      return null;
    }
    return { experimentId: row.experiment_id, variant: rowToVariant(row) };
  }

  async createSession(input: {
    experiment_id: string;
    variant_id: string;
    run_id: string | null;
  }): Promise<SessionRow> {
    const found = await this.findVariant(input.variant_id);
    if (!found || found.experimentId !== input.experiment_id) {
      throw new Error(`Unknown experiment/variant pair: ${input.experiment_id} / ${input.variant_id}`);
    }

    const row: SessionRow = {
      token: `lf_${randomHex(12)}`,
      experiment_id: input.experiment_id,
      variant_id: input.variant_id,
      run_id: input.run_id,
      created_at: new Date().toISOString(),
    };
    await this.db
      .prepare(
        "INSERT INTO mock_sessions (token, experiment_id, variant_id, run_id, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(row.token, row.experiment_id, row.variant_id, row.run_id, row.created_at)
      .run();
    return row;
  }

  async getSession(token: string): Promise<SessionRow | null> {
    return (
      (await this.db
        .prepare("SELECT * FROM mock_sessions WHERE token = ?")
        .bind(token)
        .first<SessionRow>()) ?? null
    );
  }

  async createPendingPurchase(input: {
    experiment_id: string;
    variant_id: string;
    run_id: string | null;
    creem_checkout_id: string;
    amount_cents: number;
    currency: string;
  }): Promise<Purchase> {
    const purchase = Purchase.parse({
      id: `pur_${randomHex(8)}`,
      experiment_id: input.experiment_id,
      variant_id: input.variant_id,
      run_id: input.run_id,
      creem_checkout_id: input.creem_checkout_id,
      creem_order_id: null,
      creem_customer_id: null,
      amount_cents: input.amount_cents,
      currency: input.currency,
      status: "pending",
      verified: false,
      created_at: new Date().toISOString(),
      paid_at: null,
      units_used: 0,
    });

    await this.db
      .prepare(
        `INSERT INTO mock_purchases (
          id, experiment_id, variant_id, run_id, creem_checkout_id, creem_order_id, creem_customer_id,
          amount_cents, currency, status, verified, created_at, paid_at, units_used
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        purchase.id,
        purchase.experiment_id,
        purchase.variant_id,
        purchase.run_id,
        purchase.creem_checkout_id,
        purchase.creem_order_id,
        purchase.creem_customer_id,
        purchase.amount_cents,
        purchase.currency,
        purchase.status,
        0,
        purchase.created_at,
        purchase.paid_at,
        purchase.units_used,
      )
      .run();

    return purchase;
  }

  async updatePurchaseCheckoutId(purchaseId: string, checkoutId: string): Promise<void> {
    await this.db
      .prepare("UPDATE mock_purchases SET creem_checkout_id = ? WHERE id = ?")
      .bind(checkoutId, purchaseId)
      .run();
  }

  async getPurchaseById(id: string): Promise<Purchase | null> {
    const row = await this.db
      .prepare("SELECT * FROM mock_purchases WHERE id = ?")
      .bind(id)
      .first<PurchaseDbRow>();
    return row ? rowToPurchase(row) : null;
  }

  async getPurchaseByCheckoutId(checkoutId: string): Promise<Purchase | null> {
    const row = await this.db
      .prepare("SELECT * FROM mock_purchases WHERE creem_checkout_id = ?")
      .bind(checkoutId)
      .first<PurchaseDbRow>();
    return row ? rowToPurchase(row) : null;
  }

  async listPurchases(filter?: { experimentId?: string; verifiedOnly?: boolean }): Promise<Purchase[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filter?.experimentId) {
      clauses.push("experiment_id = ?");
      params.push(filter.experimentId);
    }
    if (filter?.verifiedOnly) {
      clauses.push("verified = 1");
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const stmt = this.db.prepare(`SELECT * FROM mock_purchases ${where} ORDER BY created_at DESC`);
    const rows =
      params.length > 0 ? await stmt.bind(...params).all<PurchaseDbRow>() : await stmt.all<PurchaseDbRow>();
    return rows.results.map(rowToPurchase);
  }

  async hasProcessedWebhookEvent(eventId: string): Promise<boolean> {
    const row = await this.db
      .prepare("SELECT event_id FROM mock_webhook_events WHERE event_id = ?")
      .bind(eventId)
      .first<{ event_id: string }>();
    return row !== null;
  }

  async markWebhookEventProcessed(eventId: string, eventType: string): Promise<void> {
    await this.db
      .prepare(
        "INSERT OR IGNORE INTO mock_webhook_events (event_id, event_type, received_at) VALUES (?, ?, ?)",
      )
      .bind(eventId, eventType, new Date().toISOString())
      .run();
  }

  private async ensureApiKey(params: {
    purchase: Purchase;
    sessionToken: string | null;
    unitsTotal: number | null;
    prefix: "lf_live_" | "lf_key_";
  }): Promise<ApiKeyRow> {
    const existing = await this.db
      .prepare("SELECT * FROM mock_api_keys WHERE purchase_id = ?")
      .bind(params.purchase.id)
      .first<ApiKeyRow>();
    if (existing) {
      return existing;
    }

    const row: ApiKeyRow = {
      api_key: `${params.prefix}${randomHex(16)}`,
      purchase_id: params.purchase.id,
      session_token: params.sessionToken,
      experiment_id: params.purchase.experiment_id,
      variant_id: params.purchase.variant_id,
      units_total: params.unitsTotal,
      units_used: params.purchase.units_used,
      created_at: new Date().toISOString(),
    };
    await this.db
      .prepare(
        `INSERT INTO mock_api_keys (
          api_key, purchase_id, session_token, experiment_id, variant_id, units_total, units_used, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        row.api_key,
        row.purchase_id,
        row.session_token,
        row.experiment_id,
        row.variant_id,
        row.units_total,
        row.units_used,
        row.created_at,
      )
      .run();
    return row;
  }

  /** Marks a purchase verified only after a signed Creem webhook confirms it. */
  async confirmVerifiedPurchase(input: {
    purchaseId?: string | null;
    checkoutId: string;
    orderId: string | null;
    customerId: string | null;
    experimentId: string;
    variantId: string;
    runId: string | null;
    amountCents: number;
    currency: string;
    sessionToken: string | null;
    unitsTotal: number | null;
  }): Promise<{ purchase: Purchase; apiKey: ApiKeyRow }> {
    const existing =
      (input.purchaseId ? await this.getPurchaseById(input.purchaseId) : null) ??
      (await this.getPurchaseByCheckoutId(input.checkoutId));

    const now = new Date().toISOString();
    let purchase: Purchase;

    if (existing) {
      purchase = Purchase.parse({
        ...existing,
        creem_checkout_id: input.checkoutId || existing.creem_checkout_id,
        creem_order_id: input.orderId ?? existing.creem_order_id,
        creem_customer_id: input.customerId ?? existing.creem_customer_id,
        amount_cents: input.amountCents,
        currency: input.currency,
        status: "paid",
        verified: true,
        paid_at: existing.paid_at ?? now,
      });

      await this.db
        .prepare(
          `UPDATE mock_purchases
           SET creem_checkout_id = ?, creem_order_id = ?, creem_customer_id = ?,
               amount_cents = ?, currency = ?, status = ?, verified = 1, paid_at = ?
           WHERE id = ?`,
        )
        .bind(
          purchase.creem_checkout_id,
          purchase.creem_order_id,
          purchase.creem_customer_id,
          purchase.amount_cents,
          purchase.currency,
          purchase.status,
          purchase.paid_at,
          purchase.id,
        )
        .run();
    } else {
      purchase = Purchase.parse({
        id: `pur_${randomHex(8)}`,
        experiment_id: input.experimentId,
        variant_id: input.variantId,
        run_id: input.runId,
        creem_checkout_id: input.checkoutId,
        creem_order_id: input.orderId,
        creem_customer_id: input.customerId,
        amount_cents: input.amountCents,
        currency: input.currency,
        status: "paid",
        verified: true,
        created_at: now,
        paid_at: now,
        units_used: 0,
      });

      await this.db
        .prepare(
          `INSERT INTO mock_purchases (
            id, experiment_id, variant_id, run_id, creem_checkout_id, creem_order_id, creem_customer_id,
            amount_cents, currency, status, verified, created_at, paid_at, units_used
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
        )
        .bind(
          purchase.id,
          purchase.experiment_id,
          purchase.variant_id,
          purchase.run_id,
          purchase.creem_checkout_id,
          purchase.creem_order_id,
          purchase.creem_customer_id,
          purchase.amount_cents,
          purchase.currency,
          purchase.status,
          purchase.created_at,
          purchase.paid_at,
        )
        .run();
    }

    const apiKey = await this.ensureApiKey({
      purchase,
      sessionToken: input.sessionToken,
      unitsTotal: input.unitsTotal,
      prefix: "lf_live_",
    });
    return { purchase, apiKey };
  }

  /** Completes an unverified local checkout when Creem is not configured. */
  async confirmUnverifiedFallbackPurchase(
    purchaseId: string,
    sessionToken: string | null,
    unitsTotal: number | null,
  ): Promise<{ purchase: Purchase; apiKey: ApiKeyRow }> {
    const existing = await this.getPurchaseById(purchaseId);
    if (!existing) {
      throw new Error(`Purchase not found: ${purchaseId}`);
    }
    const now = new Date().toISOString();
    const purchase = Purchase.parse({
      ...existing,
      status: "paid",
      verified: false,
      paid_at: existing.paid_at ?? now,
    });
    await this.db
      .prepare("UPDATE mock_purchases SET status = 'paid', verified = 0, paid_at = ? WHERE id = ?")
      .bind(purchase.paid_at, purchase.id)
      .run();

    const apiKey = await this.ensureApiKey({
      purchase,
      sessionToken,
      unitsTotal,
      prefix: "lf_key_",
    });
    return { purchase, apiKey };
  }

  async markPurchaseRefunded(checkoutId: string | null, orderId: string | null): Promise<void> {
    if (checkoutId) {
      await this.db
        .prepare("UPDATE mock_purchases SET status = 'refunded' WHERE creem_checkout_id = ?")
        .bind(checkoutId)
        .run();
    }
    if (orderId) {
      await this.db
        .prepare("UPDATE mock_purchases SET status = 'refunded' WHERE creem_order_id = ?")
        .bind(orderId)
        .run();
    }
  }

  async getApiKey(secretKey: string): Promise<ApiKeyRow | null> {
    return (
      (await this.db
        .prepare("SELECT * FROM mock_api_keys WHERE api_key = ?")
        .bind(secretKey)
        .first<ApiKeyRow>()) ?? null
    );
  }

  async getApiKeyByPurchaseId(purchaseId: string): Promise<ApiKeyRow | null> {
    return (
      (await this.db
        .prepare("SELECT * FROM mock_api_keys WHERE purchase_id = ?")
        .bind(purchaseId)
        .first<ApiKeyRow>()) ?? null
    );
  }

  async getLatestApiKeyForSession(sessionToken: string): Promise<ApiKeyRow | null> {
    return (
      (await this.db
        .prepare("SELECT * FROM mock_api_keys WHERE session_token = ? ORDER BY created_at DESC LIMIT 1")
        .bind(sessionToken)
        .first<ApiKeyRow>()) ?? null
    );
  }

  async consumeImageUnit(
    secretKey: string,
    assetInput: Omit<AssetRow, "id" | "purchase_id" | "created_at">,
  ): Promise<{ apiKey: ApiKeyRow; purchase: Purchase; asset: AssetRow }> {
    const keyRecord = await this.getApiKey(secretKey);
    if (!keyRecord) {
      throw new Error("Invalid API key.");
    }
    const purchase = await this.getPurchaseById(keyRecord.purchase_id);
    if (purchase?.status !== "paid") {
      throw new Error("Account is not active.");
    }
    if (keyRecord.units_total !== null && keyRecord.units_used >= keyRecord.units_total) {
      throw new Error("Image quota exhausted for this plan.");
    }

    const nextKeyUsed = keyRecord.units_used + 1;
    const nextPurchaseUsed = purchase.units_used + 1;
    const asset: AssetRow = {
      id: `img_${randomHex(8)}`,
      purchase_id: purchase.id,
      prompt: assetInput.prompt,
      width: assetInput.width,
      height: assetInput.height,
      style: assetInput.style,
      mime_type: assetInput.mime_type,
      content_base64: assetInput.content_base64,
      provider: assetInput.provider,
      created_at: new Date().toISOString(),
    };

    await this.db
      .prepare("UPDATE mock_api_keys SET units_used = ? WHERE api_key = ?")
      .bind(nextKeyUsed, keyRecord.api_key)
      .run();
    await this.db
      .prepare("UPDATE mock_purchases SET units_used = ? WHERE id = ?")
      .bind(nextPurchaseUsed, purchase.id)
      .run();
    await this.db
      .prepare(
        `INSERT INTO mock_assets (
          id, purchase_id, prompt, width, height, style, mime_type, content_base64, provider, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        asset.id,
        asset.purchase_id,
        asset.prompt,
        asset.width,
        asset.height,
        asset.style,
        asset.mime_type,
        asset.content_base64,
        asset.provider,
        asset.created_at,
      )
      .run();

    return {
      apiKey: { ...keyRecord, units_used: nextKeyUsed },
      purchase: Purchase.parse({ ...purchase, units_used: nextPurchaseUsed }),
      asset,
    };
  }

  async getAsset(assetId: string): Promise<AssetRow | null> {
    return (
      (await this.db.prepare("SELECT * FROM mock_assets WHERE id = ?").bind(assetId).first<AssetRow>()) ??
      null
    );
  }
}
