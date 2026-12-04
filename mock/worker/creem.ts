import {
  ACTIVE_PRODUCT,
  CreemProductSummary,
  type CreemSyncAction,
  formatUnits,
  type ProductProfile,
  type Variant,
} from "@arctic/contracts";

export interface CreemProductResponse {
  id: string;
  name: string;
  price: number;
  currency: string;
  billing_type?: string;
  billing_period?: string | null;
  status?: string | null;
  description?: string | null;
}

export interface CreemCheckoutResponse {
  id: string;
  checkout_url: string;
}

export interface CreemWebhookParsed {
  eventId: string;
  eventType: string;
  checkoutId: string | null;
  orderId: string | null;
  customerId: string | null;
  productId: string | null;
  amountCents: number | null;
  currency: string | null;
  metadata: Record<string, string>;
}

const DEFAULT_CREEM_TEST_URL = "https://test-api.creem.io";

export function formatPlanTitle(variant: Variant): string {
  switch (variant.pricing_model) {
    case "credits":
      return `${variant.unit} Credit Pack`;
    case "subscription":
      return variant.billing_period === "year" ? "Annual API Plan" : "Monthly API Plan";
    case "one_time":
      return `Single Pack (${variant.unit})`;
    case "usage":
      return `Pay-As-You-Go (${variant.unit})`;
  }
}

export function formatPlanDescription(variant: Variant, profile: ProductProfile = ACTIVE_PRODUCT): string {
  if (profile.storefront.template === "lumenframe") {
    const included =
      variant.units_included !== null
        ? `Includes ${variant.units_included.toLocaleString("en-US")} high-resolution API generations.`
        : `Metered image generation billed per ${variant.unit}.`;
    return `${included} Instant API key delivery with crisp vector and raster output.`;
  }
  const included =
    variant.units_included !== null
      ? `Includes ${formatUnits(variant.units_included, profile.product.unit)}.`
      : `Billed per ${variant.unit}.`;
  return `${included} ${profile.storefront.delivery}`;
}

const USER_AGENT = `${ACTIVE_PRODUCT.slug}-api/1.0`;

function buildCreemProductPayload(brandName: string, variant: Variant): Record<string, unknown> {
  const isRecurring = variant.pricing_model === "subscription";
  // Creem requires every product price to be >= 100 minor units (1.00 EUR/USD).
  // For sub-euro per-unit usage variants, bill a prepaid meter bundle >= 100 cents.
  const creemPriceCents =
    variant.pricing_model === "usage" && variant.price_cents < 100
      ? Math.max(100, variant.price_cents * (variant.units_included ?? 100))
      : variant.price_cents;

  if (creemPriceCents < 100) {
    throw new Error(
      `Creem test mode requires product price >= 100 cents (got ${creemPriceCents} for ${variant.id}).`,
    );
  }

  const payload: Record<string, unknown> = {
    name: `${brandName} - ${formatPlanTitle(variant)}`,
    description: formatPlanDescription(variant),
    price: creemPriceCents,
    currency: variant.currency,
    billing_type: isRecurring ? "recurring" : "onetime",
    tax_mode: "exclusive",
    tax_category: "saas",
  };

  if (isRecurring) {
    payload.billing_period = variant.billing_period === "year" ? "every-year" : "every-month";
  }

  return payload;
}

function normalizeCreemProductSummary(raw: unknown): CreemProductSummary | null {
  const rec = asRecord(raw);
  if (!rec || typeof rec.id !== "string" || !rec.id.trim()) {
    return null;
  }
  const priceRaw = typeof rec.price === "number" && Number.isFinite(rec.price) ? Math.round(rec.price) : 0;
  const currencyRaw =
    typeof rec.currency === "string" && /^[A-Za-z]{3}$/.test(rec.currency.trim())
      ? rec.currency.trim().toUpperCase()
      : ACTIVE_PRODUCT.product.currency;
  const parsed = CreemProductSummary.safeParse({
    id: rec.id.trim(),
    name: typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : rec.id.trim(),
    price_cents: Math.max(0, priceRaw),
    currency: currencyRaw,
    billing_type: typeof rec.billing_type === "string" ? rec.billing_type : "onetime",
    billing_period: typeof rec.billing_period === "string" ? rec.billing_period : null,
    status: typeof rec.status === "string" ? rec.status : null,
    description: typeof rec.description === "string" ? rec.description : null,
  });
  return parsed.success ? parsed.data : null;
}

export class CreemClient {
  private readonly baseUrl: string;
  private readonly apiKey: string | null;
  private readonly fetchImpl: typeof fetch;

  constructor(apiUrl: string | undefined, apiKey: string | undefined, fetchImpl?: typeof fetch) {
    const resolvedUrl = (apiUrl?.trim() || DEFAULT_CREEM_TEST_URL).replace(/\/+$/, "");
    if (!resolvedUrl.startsWith(DEFAULT_CREEM_TEST_URL)) {
      throw new Error("CREEM_API_URL must point to https://test-api.creem.io (test mode only).");
    }
    const resolvedKey = apiKey?.trim() || null;
    if (resolvedKey && !resolvedKey.startsWith("creem_test_")) {
      throw new Error("CREEM_API_KEY must start with creem_test_.");
    }
    this.baseUrl = resolvedUrl;
    this.apiKey = resolvedKey;
    // Bind global fetch to globalThis so Cloudflare Workers does not throw "Illegal invocation".
    this.fetchImpl =
      !fetchImpl || fetchImpl === globalThis.fetch
        ? (input, init) => globalThis.fetch(input, init)
        : fetchImpl;
  }

  get isConfigured(): boolean {
    return this.apiKey !== null;
  }

  /** Lists active products in the Creem test store via GET /v1/products/search. */
  async listProducts(params?: {
    pageNumber?: number;
    pageSize?: number;
    status?: string;
  }): Promise<CreemProductSummary[]> {
    if (!this.apiKey) {
      throw new Error("CREEM_API_KEY is not configured.");
    }
    const query = new URLSearchParams({
      page_number: String(params?.pageNumber ?? 1),
      page_size: String(params?.pageSize ?? 25),
    });
    if (params?.status) {
      query.set("status", params.status);
    }

    const res = await this.fetchImpl(`${this.baseUrl}/v1/products/search?${query.toString()}`, {
      method: "GET",
      headers: {
        "x-api-key": this.apiKey,
        accept: "application/json",
        "user-agent": USER_AGENT,
      },
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Creem listProducts failed (${res.status}): ${body.slice(0, 300)}`);
    }

    const data = (await res.json()) as unknown;
    const root = asRecord(data);
    const rawItems = Array.isArray(data)
      ? data
      : Array.isArray(root?.items)
        ? root.items
        : Array.isArray(root?.products)
          ? root.products
          : [];

    const out: CreemProductSummary[] = [];
    for (const item of rawItems) {
      const summary = normalizeCreemProductSummary(item);
      if (summary) {
        out.push(summary);
      }
    }
    return out;
  }

  /** Fetches a single Creem test-mode product by id. */
  async getProduct(productId: string): Promise<CreemProductSummary | null> {
    if (!this.apiKey) {
      throw new Error("CREEM_API_KEY is not configured.");
    }
    const headers = {
      "x-api-key": this.apiKey,
      accept: "application/json",
      "user-agent": USER_AGENT,
    };

    const byQuery = await this.fetchImpl(
      `${this.baseUrl}/v1/products?product_id=${encodeURIComponent(productId)}`,
      { method: "GET", headers },
    );
    if (byQuery.ok) {
      return normalizeCreemProductSummary(await byQuery.json());
    }

    const byPath = await this.fetchImpl(`${this.baseUrl}/v1/products/${encodeURIComponent(productId)}`, {
      method: "GET",
      headers,
    });
    if (byPath.ok) {
      return normalizeCreemProductSummary(await byPath.json());
    }

    if (byPath.status === 404 || byQuery.status === 404) {
      return null;
    }
    const body = await byPath.text();
    throw new Error(`Creem getProduct failed (${byPath.status}): ${body.slice(0, 300)}`);
  }

  async createProductForVariant(brandName: string, variant: Variant): Promise<CreemProductResponse> {
    if (!this.apiKey) {
      throw new Error("CREEM_API_KEY is not configured.");
    }

    const payload = buildCreemProductPayload(brandName, variant);
    const res = await this.fetchImpl(`${this.baseUrl}/v1/products`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "user-agent": USER_AGENT,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Creem createProduct failed (${res.status}): ${body.slice(0, 300)}`);
    }

    const data = (await res.json()) as Record<string, unknown>;
    const id = typeof data.id === "string" ? data.id : null;
    if (!id) {
      throw new Error("Creem createProduct returned no product id.");
    }

    return {
      id,
      name: typeof data.name === "string" ? data.name : String(payload.name),
      price: typeof data.price === "number" ? Math.round(data.price) : Number(payload.price),
      currency: typeof data.currency === "string" ? data.currency : variant.currency,
      billing_type: typeof data.billing_type === "string" ? data.billing_type : String(payload.billing_type),
      billing_period:
        typeof data.billing_period === "string"
          ? data.billing_period
          : typeof payload.billing_period === "string"
            ? payload.billing_period
            : null,
      status: typeof data.status === "string" ? data.status : "active",
      description: typeof data.description === "string" ? data.description : String(payload.description),
    };
  }

  /** Updates an existing Creem test product in place via PATCH /v1/products/{id}. */
  async updateProductForVariant(
    productId: string,
    brandName: string,
    variant: Variant,
  ): Promise<CreemProductSummary> {
    if (!this.apiKey) {
      throw new Error("CREEM_API_KEY is not configured.");
    }

    const payload = buildCreemProductPayload(brandName, variant);
    const res = await this.fetchImpl(`${this.baseUrl}/v1/products/${encodeURIComponent(productId)}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "user-agent": USER_AGENT,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Creem updateProduct failed (${res.status}): ${body.slice(0, 300)}`);
    }

    const parsed = normalizeCreemProductSummary(await res.json());
    if (!parsed) {
      return CreemProductSummary.parse({
        id: productId,
        name: String(payload.name),
        price_cents: Number(payload.price),
        currency: variant.currency,
        billing_type: String(payload.billing_type),
        billing_period: typeof payload.billing_period === "string" ? payload.billing_period : null,
        status: "active",
        description: String(payload.description),
      });
    }
    return parsed;
  }

  /**
   * Syncs a winning pricing decision to Creem test mode:
   * attempts PATCH on the current active product when compatible, and falls back to POST /v1/products
   * if Creem rejects the mutation (e.g. billing_type transition or different store).
   */
  async syncActiveProductForVariant(params: {
    brandName: string;
    variant: Variant;
    existingProductId?: string | null;
    strategy?: "auto" | "patch_existing" | "create_new";
  }): Promise<{ action: Exclude<CreemSyncAction, "offline_fallback">; product: CreemProductSummary }> {
    const strategy = params.strategy ?? "auto";
    if (strategy !== "create_new" && params.existingProductId) {
      try {
        const patched = await this.updateProductForVariant(
          params.existingProductId,
          params.brandName,
          params.variant,
        );
        return { action: "patched", product: patched };
      } catch (err) {
        if (strategy === "patch_existing") {
          throw err;
        }
        // Fall through to creating a fresh Creem product if PATCH is not supported for this change.
      }
    }

    const created = await this.createProductForVariant(params.brandName, params.variant);
    const product = CreemProductSummary.parse({
      id: created.id,
      name: created.name,
      price_cents: Math.round(created.price),
      currency: created.currency.toUpperCase(),
      billing_type:
        created.billing_type ?? (params.variant.pricing_model === "subscription" ? "recurring" : "onetime"),
      billing_period: created.billing_period ?? null,
      status: created.status ?? "active",
      description: created.description ?? formatPlanDescription(params.variant),
    });
    return { action: "created", product };
  }

  async createCheckout(params: {
    productId: string;
    requestId: string;
    successUrl: string;
    metadata: Record<string, string>;
    /** Pre-fills the email on Creem's checkout page. */
    customerEmail?: string;
  }): Promise<CreemCheckoutResponse> {
    if (!this.apiKey) {
      throw new Error("CREEM_API_KEY is not configured.");
    }

    const res = await this.fetchImpl(`${this.baseUrl}/v1/checkouts`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "user-agent": USER_AGENT,
      },
      body: JSON.stringify({
        product_id: params.productId,
        request_id: params.requestId,
        success_url: params.successUrl,
        metadata: params.metadata,
        ...(params.customerEmail ? { customer: { email: params.customerEmail } } : {}),
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Creem createCheckout failed (${res.status}): ${body.slice(0, 300)}`);
    }

    const data = (await res.json()) as Record<string, unknown>;
    const id = typeof data.id === "string" ? data.id : null;
    const checkoutUrl = typeof data.checkout_url === "string" ? data.checkout_url : null;
    if (!id || !checkoutUrl) {
      throw new Error("Creem createCheckout returned incomplete response.");
    }

    return { id, checkout_url: checkoutUrl };
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Verifies Creem's HMAC-SHA256 hex signature using Web Crypto (Workers & Node compatible). */
export async function verifyCreemWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): Promise<boolean> {
  if (!signatureHeader || !secret) {
    return false;
  }

  const normalized = signatureHeader
    .trim()
    .replace(/^sha256=/i, "")
    .toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) {
    return false;
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
  const expected = bytesToHex(new Uint8Array(sigBuffer));
  return constantTimeEqualHex(expected, normalized);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function extractStringId(value: unknown): string | null {
  if (typeof value === "string" && value.length > 0) {
    return value;
  }
  const obj = asRecord(value);
  if (obj && typeof obj.id === "string" && obj.id.length > 0) {
    return obj.id;
  }
  return null;
}

function extractStringMetadata(value: unknown): Record<string, string> {
  const obj = asRecord(value);
  if (!obj) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string") {
      result[k] = v;
    } else if (typeof v === "number" || typeof v === "boolean") {
      result[k] = String(v);
    }
  }
  return result;
}

export function parseCreemWebhookEvent(payload: unknown): CreemWebhookParsed | null {
  const root = asRecord(payload);
  if (!root) {
    return null;
  }

  const eventId = typeof root.id === "string" ? root.id : null;
  const eventType =
    typeof root.eventType === "string"
      ? root.eventType
      : typeof root.event_type === "string"
        ? root.event_type
        : typeof root.type === "string"
          ? root.type
          : null;

  if (!eventId || !eventType) {
    return null;
  }

  const obj = asRecord(root.object) ?? {};
  const orderObj = asRecord(obj.order);
  const productObj = asRecord(obj.product);

  const checkoutId =
    eventType.startsWith("checkout.") && typeof obj.id === "string"
      ? obj.id
      : (extractStringId(obj.checkout) ?? (typeof obj.checkout_id === "string" ? obj.checkout_id : null));

  const orderId =
    extractStringId(obj.order) ??
    (eventType.startsWith("order.") && typeof obj.id === "string" ? obj.id : null);

  const customerId = extractStringId(obj.customer);
  const productId = extractStringId(obj.product);

  const rawAmount =
    (orderObj && typeof orderObj.amount === "number" ? orderObj.amount : null) ??
    (typeof obj.amount === "number" ? obj.amount : null) ??
    (productObj && typeof productObj.price === "number" ? productObj.price : null);

  const rawCurrency =
    (orderObj && typeof orderObj.currency === "string" ? orderObj.currency : null) ??
    (typeof obj.currency === "string" ? obj.currency : null) ??
    (productObj && typeof productObj.currency === "string" ? productObj.currency : null);

  const metadata = {
    ...extractStringMetadata(orderObj?.metadata),
    ...extractStringMetadata(obj.metadata),
  };

  return {
    eventId,
    eventType,
    checkoutId,
    orderId,
    customerId,
    productId,
    amountCents: rawAmount !== null ? Math.round(rawAmount) : null,
    currency: rawCurrency ? rawCurrency.toUpperCase() : null,
    metadata,
  };
}
