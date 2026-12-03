import type { Variant } from "@arctic/contracts";

export interface CreemProductResponse {
  id: string;
  name: string;
  price: number;
  currency: string;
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

export function formatPlanDescription(variant: Variant): string {
  const included =
    variant.units_included !== null
      ? `Includes ${variant.units_included.toLocaleString("en-US")} high-resolution API generations.`
      : `Metered image generation billed per ${variant.unit}.`;
  return `${included} Instant API key delivery with crisp vector and raster output.`;
}

export class CreemClient {
  private readonly baseUrl: string;
  private readonly apiKey: string | null;

  constructor(apiUrl: string | undefined, apiKey: string | undefined) {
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
  }

  get isConfigured(): boolean {
    return this.apiKey !== null;
  }

  async createProductForVariant(brandName: string, variant: Variant): Promise<CreemProductResponse> {
    if (!this.apiKey) {
      throw new Error("CREEM_API_KEY is not configured.");
    }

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

    const res = await fetch(`${this.baseUrl}/v1/products`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "user-agent": "lumenframe-api/1.0",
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
      price: typeof data.price === "number" ? data.price : variant.price_cents,
      currency: typeof data.currency === "string" ? data.currency : variant.currency,
    };
  }

  async createCheckout(params: {
    productId: string;
    requestId: string;
    successUrl: string;
    metadata: Record<string, string>;
  }): Promise<CreemCheckoutResponse> {
    if (!this.apiKey) {
      throw new Error("CREEM_API_KEY is not configured.");
    }

    const res = await fetch(`${this.baseUrl}/v1/checkouts`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "user-agent": "lumenframe-api/1.0",
      },
      body: JSON.stringify({
        product_id: params.productId,
        request_id: params.requestId,
        success_url: params.successUrl,
        metadata: params.metadata,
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
