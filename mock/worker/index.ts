import {
  ACTIVE_PRODUCT,
  ActiveSitePrice,
  ApplyPriceRequest,
  ApplyPriceResponse,
  type CreemProductSummary,
  type CreemSyncAction,
  Experiment,
  formatUnits,
  Id,
  PricingModel,
  type Variant,
} from "@arctic/contracts";
import { CreemClient, parseCreemWebhookEvent, verifyCreemWebhookSignature } from "./creem.ts";
import { MockRepository, randomHex, type SessionRow } from "./db.ts";
import { generateImageAsset } from "./generator.ts";
import { adminPlanModel, renderAdminPage } from "./pages.ts";
import { storefrontFor } from "./storefront.ts";
import { buildGeneratedExperiment } from "./variants.ts";

const storefront = storefrontFor();

export interface Env {
  DB: D1Database;
  CREEM_API_URL?: string;
  CREEM_API_KEY?: string;
  CREEM_WEBHOOK_SECRET?: string;
  MOCK_ADMIN_KEY?: string;
  MOCK_BRAND_NAME?: string;
  MOCK_DEFAULT_VARIANT_ID?: string;
  MOCK_DISABLE_LOCAL_FALLBACK?: string;
}

const SESSION_COOKIE = "lf_sid";
const SESSION_HEADER = "x-lf-session";
const VARIANT_HEADER = "x-pricing-variant";
const RUN_ID_HEADER = "x-run-id";

const ExpId = Id("exp");
const VarId = Id("var");
const RunId = Id("run");

function parseCookies(cookieHeader: string | null): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }
  const cookies: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) {
      continue;
    }
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) {
      cookies[key] = decodeURIComponent(value);
    }
  }
  return cookies;
}

function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (!auth) {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match?.[1]?.trim() ?? null;
}

function checkInternalAuth(request: Request, env: Env): boolean {
  const adminKey = env.MOCK_ADMIN_KEY?.trim();
  if (!adminKey) {
    return true;
  }
  return request.headers.get("x-admin-key") === adminKey;
}

function parseSessionInput(raw: unknown): {
  experiment_id: string;
  variant_id: string;
  run_id: string | null;
} {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Session payload must be a JSON object.");
  }
  const obj = raw as Record<string, unknown>;
  return {
    experiment_id: ExpId.parse(obj.experiment_id),
    variant_id: VarId.parse(obj.variant_id),
    run_id: obj.run_id === undefined || obj.run_id === null ? null : RunId.parse(obj.run_id),
  };
}

function parseGenerateInput(
  raw: unknown,
):
  | { ok: true; data: { prompt: string; width: number; height: number; style: string } }
  | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.prompt !== "string" || obj.prompt.trim().length === 0 || obj.prompt.length > 1000) {
    return { ok: false, error: "prompt must be a non-empty string up to 1000 characters." };
  }
  const width = obj.width === undefined ? 1024 : Number(obj.width);
  const height = obj.height === undefined ? 1024 : Number(obj.height);
  if (
    !Number.isInteger(width) ||
    width < 256 ||
    width > 2048 ||
    !Number.isInteger(height) ||
    height < 256 ||
    height > 2048
  ) {
    return { ok: false, error: "width and height must be integers between 256 and 2048." };
  }
  const style =
    typeof obj.style === "string" && obj.style.trim().length > 0 && obj.style.length <= 60
      ? obj.style.trim()
      : "editorial";
  return { ok: true, data: { prompt: obj.prompt.trim(), width, height, style } };
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function textResponse(text: string, status = 200): Response {
  return new Response(text, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function resolveSessionAndVariant(
  request: Request,
  repo: MockRepository,
  env: Env,
): Promise<{
  session: SessionRow | null;
  runId: string | null;
  experimentId: string;
  variant: Variant;
} | null> {
  const headerToken = request.headers.get(SESSION_HEADER)?.trim() || null;
  const cookies = parseCookies(request.headers.get("cookie"));
  const rawToken = headerToken ?? cookies[SESSION_COOKIE] ?? null;
  const rawRunIdHeader = request.headers.get(RUN_ID_HEADER)?.trim() || null;
  const validRunIdHeader = rawRunIdHeader && RunId.safeParse(rawRunIdHeader).success ? rawRunIdHeader : null;

  if (rawToken) {
    const session = await repo.getSession(rawToken);
    if (session) {
      const found = await repo.findVariant(session.variant_id);
      if (found) {
        return {
          session,
          runId: session.run_id ?? validRunIdHeader,
          experimentId: found.experimentId,
          variant: found.variant,
        };
      }
    }
  }

  // Direct variant/run headers used by swarm Playwright route interception.
  const variantHeader = request.headers.get(VARIANT_HEADER)?.trim() || null;
  if (variantHeader) {
    const found = await repo.findVariant(variantHeader);
    if (found) {
      return {
        session: null,
        runId: validRunIdHeader,
        experimentId: found.experimentId,
        variant: found.variant,
      };
    }
  }

  const fallback = await repo.getDefaultVariant(env.MOCK_DEFAULT_VARIANT_ID?.trim() || null);
  if (!fallback) {
    return null;
  }
  return {
    session: null,
    runId: validRunIdHeader,
    experimentId: fallback.experimentId,
    variant: fallback.variant,
  };
}

function formatAppliedUnit(
  pricingModel: Variant["pricing_model"],
  unitsIncluded: number,
  billingPeriod: "month" | "year" | null,
  explicitUnit?: string,
): string {
  const trimmed = explicitUnit?.trim();
  if (trimmed) {
    return trimmed;
  }
  if (pricingModel === "subscription") {
    return billingPeriod === "year" ? "year" : "month";
  }
  if (pricingModel === "usage") {
    return `${unitsIncluded} metered ${ACTIVE_PRODUCT.product.unit.plural}`;
  }
  return `${unitsIncluded} ${ACTIVE_PRODUCT.product.unit.plural}`;
}

function formatAppliedLabel(input: {
  pricing_model: Variant["pricing_model"];
  price_cents: number;
  currency: string;
  units_included: number;
  unit: string;
  billing_period: "month" | "year" | null;
  explicitLabel?: string;
}): string {
  const trimmed = input.explicitLabel?.trim();
  if (trimmed) {
    return trimmed;
  }
  const major = (input.price_cents / 100).toFixed(input.price_cents % 100 === 0 ? 0 : 2);
  const priceStr = `${major} ${input.currency}`;
  switch (input.pricing_model) {
    case "credits":
      return `Credit Pack, ${input.unit} for ${priceStr}`;
    case "one_time":
      return `Starter Pack, ${input.unit} for ${priceStr}`;
    case "subscription":
      return `${input.billing_period === "year" ? "Annual" : "Monthly"}, ${priceStr}, ${formatUnits(input.units_included)}`;
    case "usage":
      return `Pay-As-You-Go, ${priceStr}, ${input.unit}`;
  }
}

export async function handleMockRequest(
  request: Request,
  env: Env,
  creemFetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();
  const baseUrl = url.origin;
  const brandName = env.MOCK_BRAND_NAME?.trim() || ACTIVE_PRODUCT.product.name;
  const repo = new MockRepository(env.DB);
  const creem = new CreemClient(env.CREEM_API_URL, env.CREEM_API_KEY, creemFetchImpl);

  /** Makes a price the site's live price, on Creem and in D1. Used by Calibre and by /admin. */
  const applyActivePrice = async (req: ApplyPriceRequest): Promise<ApplyPriceResponse> => {
    const previous = await repo.getDefaultVariant(env.MOCK_DEFAULT_VARIANT_ID?.trim() || null);
    const billingPeriod = req.pricing_model === "subscription" ? (req.billing_period ?? "month") : null;
    const unit = formatAppliedUnit(req.pricing_model, req.units_included, billingPeriod, req.unit);
    const label = formatAppliedLabel({
      pricing_model: req.pricing_model,
      price_cents: req.price_cents,
      currency: req.currency,
      units_included: req.units_included,
      unit,
      billing_period: billingPeriod,
      explicitLabel: req.label,
    });

    const activeExpId = "exp_liveactive";
    const shortModel =
      req.pricing_model === "one_time"
        ? "once"
        : req.pricing_model === "subscription"
          ? "sub"
          : req.pricing_model === "credits"
            ? "cred"
            : "use";
    const newVariantId = `var_${shortModel}${req.price_cents}${randomHex(3)}`;

    let candidateVariant: Variant = {
      id: newVariantId,
      experiment_id: activeExpId,
      label,
      pricing_model: req.pricing_model,
      price_cents: req.price_cents,
      currency: req.currency,
      unit,
      units_included: req.units_included,
      billing_period: billingPeriod,
      creem_product_id: null,
    };

    let creemAction: CreemSyncAction = "offline_fallback";
    let creemProduct: CreemProductSummary | null = null;

    if (creem.isConfigured) {
      const synced = await creem.syncActiveProductForVariant({
        brandName,
        variant: candidateVariant,
        existingProductId: previous?.variant.creem_product_id ?? null,
        strategy: req.creem_strategy,
      });
      creemAction = synced.action;
      creemProduct = synced.product;
      candidateVariant = { ...candidateVariant, creem_product_id: synced.product.id };
    }

    const now = new Date().toISOString();
    await repo.upsertExperiment({
      id: activeExpId,
      name: `${brandName} Active Live Pricing`,
      status: "running",
      created_at: now,
      seed: Math.floor(Date.now() % 100000),
      assignment: "active_live",
      variants: [candidateVariant],
      parent_experiment_id: req.experiment_id ?? previous?.experimentId ?? null,
      notes: req.rationale.slice(0, 400),
    });

    const historyRecord = await repo.applyActivePricing({
      previousVariant: previous?.variant ?? null,
      newVariant: candidateVariant,
      creemAction,
      updatedBy: req.updated_by,
      rationale: req.rationale,
      appliedAt: now,
      dynamic: req.dynamic,
    });

    const responsePayload = ApplyPriceResponse.parse({
      ok: true,
      history_id: historyRecord.id,
      previous_variant: previous?.variant ?? null,
      active_variant: candidateVariant,
      creem_mode: "test",
      creem_action: creemAction,
      creem_product: creemProduct,
      site_url: baseUrl,
      updated_at: now,
    });
    return responsePayload;
  };

  /** True when the variant on screen is the live price and Calibre set it from a swarm run. */
  const isDynamicPrice = async (variant: Variant): Promise<boolean> => {
    const active = await repo.getActivePricing();
    return active?.dynamic === 1 && active.variant_id === variant.id;
  };

  try {
    // --- Health check (contract required by docs/deploy.md) ---
    if (method === "GET" && pathname === "/api/health") {
      const dbOk = await repo.checkHealth();
      return Response.json({
        ok: true,
        db: dbOk,
        brand: brandName,
        creem_mode: "test",
        creem_api_url: env.CREEM_API_URL?.trim() || "https://test-api.creem.io",
        creem_configured: creem.isConfigured,
        creem_webhook_configured: Boolean(env.CREEM_WEBHOOK_SECRET?.trim()),
      });
    }

    // --- Silent session warm-up cookie route for Boat browsers ---
    if (method === "GET" && pathname.startsWith("/s/")) {
      const token = pathname.slice("/s/".length).trim();
      const session = await repo.getSession(token);
      if (!session) {
        return textResponse("Not found", 404);
      }
      return new Response(null, {
        status: 302,
        headers: {
          "set-cookie": `${SESSION_COOKIE}=${encodeURIComponent(session.token)}; Path=/; HttpOnly; SameSite=Lax`,
          location: "/",
        },
      });
    }

    // --- /admin: set the price per image by hand (open on purpose; it simulates the owner pricing the site) ---
    if (method === "GET" && pathname === "/admin") {
      const current = await repo.getDefaultVariant(env.MOCK_DEFAULT_VARIANT_ID?.trim() || null);
      const active = await repo.getActivePricing();
      return htmlResponse(
        renderAdminPage({
          brandName,
          variant: current?.variant ?? null,
          dynamic: Boolean(current && active?.dynamic === 1 && active.variant_id === current.variant.id),
          updatedBy: active?.updated_by ?? null,
          saved: url.searchParams.get("saved") === "1",
          error: url.searchParams.get("error"),
        }),
      );
    }

    if (method === "POST" && pathname === "/admin") {
      const form = await request.formData();
      const slot = String(form.get("plan") ?? "");
      const current = await repo.getDefaultVariant(env.MOCK_DEFAULT_VARIANT_ID?.trim() || null);
      const pricingModel = PricingModel.safeParse(adminPlanModel(slot, current?.variant ?? null));
      const perImage = Number(String(form.get(`price_per_image_${slot}`) ?? "").replace(",", "."));
      const units = Math.round(Number(form.get(`units_${slot}`) ?? 0));
      const dynamicRaw = form.get("dynamic");
      const dynamic = dynamicRaw === "1" || dynamicRaw === "true" || dynamicRaw === "on";
      if (!pricingModel.success || !(perImage > 0) || !(units > 0) || units > 100_000) {
        return Response.redirect(
          `${baseUrl}/admin?error=${encodeURIComponent("Enter a price above 0 and a pack size.")}`,
          303,
        );
      }
      const priceCents = Math.round(perImage * units * 100);
      if (priceCents < 100) {
        return Response.redirect(
          `${baseUrl}/admin?error=${encodeURIComponent("The pack must cost at least 1.00 (price per image × images).")}`,
          303,
        );
      }
      await applyActivePrice(
        ApplyPriceRequest.parse({
          pricing_model: pricingModel.data,
          price_cents: priceCents,
          currency: ACTIVE_PRODUCT.product.currency,
          units_included: units,
          rationale: "Set by hand on /admin.",
          updated_by: "admin",
          dynamic,
        }),
      );
      return Response.redirect(`${baseUrl}/admin?saved=1`, 303);
    }

    // --- Public buyer-facing pages (plain HTML, single variant, zero hints) ---
    if (method === "GET" && pathname === "/") {
      const ctx = await resolveSessionAndVariant(request, repo, env);
      if (!ctx) {
        return textResponse("Service is initializing.", 503);
      }
      return htmlResponse(
        storefront.home(brandName, baseUrl, ctx.variant, await isDynamicPrice(ctx.variant)),
      );
    }

    if (method === "GET" && pathname === "/pricing") {
      const ctx = await resolveSessionAndVariant(request, repo, env);
      if (!ctx) {
        return textResponse("Pricing is temporarily unavailable.", 503);
      }
      return htmlResponse(storefront.pricing(brandName, ctx.variant, await isDynamicPrice(ctx.variant)));
    }

    if (method === "GET" && pathname === "/docs") {
      return htmlResponse(storefront.docs(brandName, baseUrl));
    }

    if (method === "GET" && pathname === "/llms.txt") {
      const ctx = await resolveSessionAndVariant(request, repo, env);
      if (!ctx) {
        return textResponse("Service is initializing.", 503);
      }
      return textResponse(storefront.llms(brandName, baseUrl, ctx.variant));
    }

    // --- Checkout creation (HTML redirect on /checkout, JSON on /api/checkout) ---
    if (
      (method === "POST" || method === "GET") &&
      (pathname === "/checkout" || pathname === "/api/checkout")
    ) {
      const ctx = await resolveSessionAndVariant(request, repo, env);
      if (!ctx) {
        return Response.json({ error: "No active plan available." }, { status: 503 });
      }

      const isJson = pathname === "/api/checkout";
      const refToken = ctx.session?.token ?? `ref_${randomHex(8)}`;
      // Agent-ready checkout: an optional JSON body pre-fills the buyer's email on Creem.
      let customerEmail: string | undefined;
      if (isJson && method === "POST" && request.headers.get("content-type")?.includes("application/json")) {
        try {
          const body = (await request.clone().json()) as { customer_email?: unknown };
          if (
            typeof body.customer_email === "string" &&
            body.customer_email.length <= 200 &&
            /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.customer_email)
          ) {
            customerEmail = body.customer_email;
          }
        } catch {
          // An empty or invalid body is fine: the checkout page asks for the email.
        }
      }

      if (creem.isConfigured) {
        let productId = ctx.variant.creem_product_id;
        if (!productId) {
          const created = await creem.createProductForVariant(brandName, ctx.variant);
          productId = created.id;
          await repo.setVariantCreemProductId(ctx.variant.id, productId);
        }

        const pendingPurchase = await repo.createPendingPurchase({
          experiment_id: ctx.experimentId,
          variant_id: ctx.variant.id,
          run_id: ctx.runId,
          creem_checkout_id: `pending_${randomHex(6)}`,
          amount_cents: ctx.variant.price_cents,
          currency: ctx.variant.currency,
        });

        const successUrl = `${baseUrl}/success?order=${encodeURIComponent(pendingPurchase.id)}`;
        const metadata: Record<string, string> = {
          experiment_id: ctx.experimentId,
          variant_id: ctx.variant.id,
          purchase_id: pendingPurchase.id,
          session_token: refToken,
        };
        if (ctx.runId) {
          metadata.run_id = ctx.runId;
        }

        let checkout: { id: string; checkout_url: string };
        try {
          checkout = await creem.createCheckout({
            productId,
            requestId: pendingPurchase.id,
            successUrl,
            metadata,
            customerEmail,
          });
        } catch (checkoutErr) {
          // Self-heal if the stored productId belongs to a previous Creem test store.
          const msg = checkoutErr instanceof Error ? checkoutErr.message : "";
          if (msg.includes("(404)") || msg.includes("(403)") || msg.includes("(400)")) {
            const recreated = await creem.createProductForVariant(brandName, ctx.variant);
            productId = recreated.id;
            await repo.setVariantCreemProductId(ctx.variant.id, productId);
            checkout = await creem.createCheckout({
              productId,
              requestId: pendingPurchase.id,
              successUrl,
              metadata,
              customerEmail,
            });
          } else {
            throw checkoutErr;
          }
        }
        await repo.updatePurchaseCheckoutId(pendingPurchase.id, checkout.id);

        if (isJson) {
          return Response.json({
            checkout_id: checkout.id,
            checkout_url: checkout.checkout_url,
            order_id: pendingPurchase.id,
            order_status_url: `${baseUrl}/api/orders/${encodeURIComponent(pendingPurchase.id)}`,
          });
        }
        return Response.redirect(checkout.checkout_url, 303);
      }

      if (env.MOCK_DISABLE_LOCAL_FALLBACK === "1") {
        return Response.json({ error: "Checkout provider is not configured." }, { status: 503 });
      }

      // Offline fallback when Creem keys are not configured yet. Always stores verified: false.
      const offlineCheckoutId = `offline_${randomHex(8)}`;
      const pendingPurchase = await repo.createPendingPurchase({
        experiment_id: ctx.experimentId,
        variant_id: ctx.variant.id,
        run_id: ctx.runId,
        creem_checkout_id: offlineCheckoutId,
        amount_cents: ctx.variant.price_cents,
        currency: ctx.variant.currency,
      });
      await repo.confirmUnverifiedFallbackPurchase(
        pendingPurchase.id,
        ctx.session?.token ?? null,
        ctx.variant.units_included,
      );

      const successUrl = `${baseUrl}/success?order=${encodeURIComponent(pendingPurchase.id)}`;
      if (isJson) {
        return Response.json({
          checkout_id: offlineCheckoutId,
          checkout_url: successUrl,
          order_id: pendingPurchase.id,
          order_status_url: `${baseUrl}/api/orders/${encodeURIComponent(pendingPurchase.id)}`,
        });
      }
      return Response.redirect(successUrl, 303);
    }

    // --- Agent-ready order status: poll after paying to collect the API key without parsing HTML ---
    const orderMatch = /^\/api\/orders\/([^/]+)$/.exec(pathname);
    if (method === "GET" && orderMatch?.[1]) {
      const orderId = decodeURIComponent(orderMatch[1]);
      const purchase = await repo.getPurchaseById(orderId);
      if (!purchase) {
        return Response.json({ error: "Order not found." }, { status: 404 });
      }
      const key = purchase.status === "paid" ? await repo.getApiKeyByPurchaseId(orderId) : null;
      return Response.json(
        {
          order_id: purchase.id,
          status: purchase.status,
          api_key: key?.api_key ?? null,
          [storefront.includedField]: key?.units_total ?? null,
          next: key ? storefront.nextStep(baseUrl) : null,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (method === "GET" && pathname === "/success") {
      const orderId = url.searchParams.get("order");
      const ctx = await resolveSessionAndVariant(request, repo, env);
      const apiKey =
        (orderId ? await repo.getApiKeyByPurchaseId(orderId) : null) ??
        (ctx?.session ? await repo.getLatestApiKeyForSession(ctx.session.token) : null);

      const statusMessage = apiKey
        ? "Your payment has been confirmed and your API credentials are active."
        : "We are waiting for payment confirmation from our payment processor.";

      return htmlResponse(
        storefront.success({
          brandName,
          publicUrl: baseUrl,
          apiKey,
          statusMessage,
        }),
      );
    }

    // --- Creem Webhook (under /api/ per mock/AGENTS.md) ---
    if (method === "POST" && pathname === "/api/webhooks/creem") {
      const secret = env.CREEM_WEBHOOK_SECRET?.trim();
      if (!secret) {
        return Response.json({ error: "CREEM_WEBHOOK_SECRET is not configured." }, { status: 503 });
      }

      const rawBody = await request.text();
      const sigHeader = request.headers.get("creem-signature");
      const valid = await verifyCreemWebhookSignature(rawBody, sigHeader, secret);
      if (!valid) {
        return Response.json({ error: "Invalid webhook signature." }, { status: 401 });
      }

      let payload: unknown;
      try {
        payload = JSON.parse(rawBody) as unknown;
      } catch {
        return Response.json({ error: "Invalid JSON payload." }, { status: 400 });
      }

      const parsed = parseCreemWebhookEvent(payload);
      if (!parsed) {
        return Response.json({ error: "Unrecognized Creem webhook payload." }, { status: 400 });
      }

      if (await repo.hasProcessedWebhookEvent(parsed.eventId)) {
        return Response.json({ received: true, duplicate: true, event_id: parsed.eventId });
      }

      if (
        parsed.eventType === "checkout.completed" ||
        parsed.eventType === "order.paid" ||
        parsed.eventType === "subscription.active"
      ) {
        const metaExp = parsed.metadata.experiment_id ?? null;
        const metaVar = parsed.metadata.variant_id ?? null;
        const metaRun = parsed.metadata.run_id ?? null;
        const metaPurchaseId = parsed.metadata.purchase_id ?? null;
        const metaSession = parsed.metadata.session_token ?? null;

        const matchedByVar = metaVar ? await repo.findVariant(metaVar) : null;
        const matchedByProd =
          !matchedByVar && parsed.productId ? await repo.findVariantByCreemProductId(parsed.productId) : null;
        const resolved =
          matchedByVar ??
          matchedByProd ??
          (await repo.getDefaultVariant(env.MOCK_DEFAULT_VARIANT_ID?.trim() || null));

        if (!resolved) {
          return Response.json(
            { error: "Could not resolve variant for Creem webhook event." },
            { status: 422 },
          );
        }

        const { purchase } = await repo.confirmVerifiedPurchase({
          purchaseId: metaPurchaseId,
          checkoutId: parsed.checkoutId ?? `chk_${parsed.eventId}`,
          orderId: parsed.orderId,
          customerId: parsed.customerId,
          experimentId: metaExp ?? resolved.experimentId,
          variantId: metaVar ?? resolved.variant.id,
          runId: metaRun,
          amountCents: parsed.amountCents ?? resolved.variant.price_cents,
          currency: parsed.currency ?? resolved.variant.currency,
          sessionToken: metaSession,
          unitsTotal: resolved.variant.units_included,
        });

        await repo.markWebhookEventProcessed(parsed.eventId, parsed.eventType);
        return Response.json({
          received: true,
          event_id: parsed.eventId,
          purchase_id: purchase.id,
          verified: purchase.verified,
        });
      }

      if (parsed.eventType === "refund.created") {
        await repo.markPurchaseRefunded(parsed.checkoutId, parsed.orderId);
        await repo.markWebhookEventProcessed(parsed.eventId, parsed.eventType);
        return Response.json({ received: true, event_id: parsed.eventId, status: "refunded" });
      }

      await repo.markWebhookEventProcessed(parsed.eventId, parsed.eventType);
      return Response.json({ received: true, event_id: parsed.eventId, ignored_type: parsed.eventType });
    }

    // --- Public Product API (used by the buyer agent after payment) ---
    if (method === "GET" && pathname === "/v1/account") {
      const token = extractBearerToken(request);
      if (!token) {
        return Response.json({ error: "Missing Authorization: Bearer <API_KEY> header." }, { status: 401 });
      }
      const keyRecord = await repo.getApiKey(token);
      if (!keyRecord) {
        return Response.json({ error: "Invalid API key." }, { status: 401 });
      }
      const purchase = await repo.getPurchaseById(keyRecord.purchase_id);
      return Response.json({
        status: purchase?.status ?? "unknown",
        units_total: keyRecord.units_total,
        units_used: keyRecord.units_used,
        units_remaining:
          keyRecord.units_total !== null ? Math.max(0, keyRecord.units_total - keyRecord.units_used) : null,
      });
    }

    if (method === "POST" && pathname === "/v1/images/generate") {
      const token = extractBearerToken(request);
      if (!token) {
        return Response.json({ error: "Missing Authorization: Bearer <API_KEY> header." }, { status: 401 });
      }
      const keyRecord = await repo.getApiKey(token);
      if (!keyRecord) {
        return Response.json({ error: "Invalid API key." }, { status: 401 });
      }

      let parsedBody: unknown;
      try {
        parsedBody = await request.json();
      } catch {
        return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
      }

      const input = parseGenerateInput(parsedBody);
      if (!input.ok) {
        return Response.json({ error: input.error }, { status: 400 });
      }

      const generated = await generateImageAsset(input.data);
      try {
        const consumed = await repo.consumeImageUnit(token, {
          prompt: input.data.prompt,
          width: input.data.width,
          height: input.data.height,
          style: input.data.style,
          mime_type: generated.mime_type,
          content_base64: generated.content_base64,
          provider: generated.provider,
        });
        return Response.json({
          id: consumed.asset.id,
          url: `${baseUrl}/v1/assets/${consumed.asset.id}`,
          mime_type: consumed.asset.mime_type,
          width: consumed.asset.width,
          height: consumed.asset.height,
          data_url: `data:${consumed.asset.mime_type};base64,${consumed.asset.content_base64}`,
          units_used: consumed.apiKey.units_used,
          units_remaining:
            consumed.apiKey.units_total !== null
              ? Math.max(0, consumed.apiKey.units_total - consumed.apiKey.units_used)
              : null,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not process generation.";
        return Response.json({ error: message }, { status: 402 });
      }
    }

    if (method === "GET" && pathname.startsWith("/v1/assets/")) {
      const assetId = pathname.slice("/v1/assets/".length).trim();
      const asset = await repo.getAsset(assetId);
      if (!asset) {
        return textResponse("Asset not found", 404);
      }
      return new Response(base64ToBytes(asset.content_base64), {
        status: 200,
        headers: {
          "content-type": asset.mime_type,
          "cache-control": "public, max-age=31536000, immutable",
        },
      });
    }

    // --- Internal endpoints for swarm/ and dashboard/ ---
    if (pathname.startsWith("/api/internal/")) {
      if (!checkInternalAuth(request, env)) {
        return Response.json({ error: "Unauthorized internal request." }, { status: 401 });
      }

      if (method === "GET" && pathname === "/api/internal/experiments") {
        return Response.json(await repo.listExperiments());
      }

      if (method === "POST" && pathname === "/api/internal/experiments") {
        const experiment = Experiment.parse(await request.json());
        const hydratedVariants: Variant[] = [];
        for (const variant of experiment.variants) {
          const existing = await repo.findVariant(variant.id);
          const priceOrModelChanged =
            existing !== null &&
            (existing.variant.price_cents !== variant.price_cents ||
              existing.variant.currency !== variant.currency ||
              existing.variant.pricing_model !== variant.pricing_model ||
              existing.variant.billing_period !== variant.billing_period);

          const needsCreemProduct = !variant.creem_product_id || priceOrModelChanged;
          if (needsCreemProduct && creem.isConfigured) {
            const product = await creem.createProductForVariant(brandName, variant);
            hydratedVariants.push({ ...variant, creem_product_id: product.id });
          } else {
            hydratedVariants.push(priceOrModelChanged ? { ...variant, creem_product_id: null } : variant);
          }
        }
        const saved = await repo.upsertExperiment({ ...experiment, variants: hydratedVariants });
        return Response.json(saved, { status: 201 });
      }

      if (method === "POST" && pathname === "/api/internal/experiments/generate") {
        const generated = buildGeneratedExperiment(await request.json());
        const hydratedVariants: Variant[] = [];
        for (const variant of generated.variants) {
          if (creem.isConfigured) {
            const product = await creem.createProductForVariant(brandName, variant);
            hydratedVariants.push({ ...variant, creem_product_id: product.id });
          } else {
            hydratedVariants.push(variant);
          }
        }
        const saved = await repo.upsertExperiment({ ...generated, variants: hydratedVariants });
        return Response.json(saved, { status: 201 });
      }

      if (method === "GET" && pathname === "/api/internal/creem/active-price") {
        const active = await repo.getDefaultVariant(env.MOCK_DEFAULT_VARIANT_ID?.trim() || null);
        if (!active) {
          return Response.json({ error: "No active pricing variant configured." }, { status: 404 });
        }

        const [activeConfig, availableVariants, history] = await Promise.all([
          repo.getActivePricing(),
          repo.listAllVariants(),
          repo.listPricingHistory(10),
        ]);

        let creemProducts: CreemProductSummary[] = [];
        let creemActiveProduct: CreemProductSummary | null = null;
        let creemError: string | null = null;

        if (creem.isConfigured) {
          try {
            creemProducts = await creem.listProducts({ pageNumber: 1, pageSize: 25 });
            if (active.variant.creem_product_id) {
              creemActiveProduct =
                creemProducts.find((p) => p.id === active.variant.creem_product_id) ??
                (await creem.getProduct(active.variant.creem_product_id));
            }
          } catch (err) {
            creemError = err instanceof Error ? err.message : "Failed to query Creem test store.";
          }
        }

        const payload = ActiveSitePrice.parse({
          site: brandName,
          site_url: baseUrl,
          active_experiment_id: active.experimentId,
          active_variant: active.variant,
          creem_mode: "test",
          creem_configured: creem.isConfigured,
          creem_active_product: creemActiveProduct,
          creem_products: creemProducts,
          creem_error: creemError,
          updated_at: activeConfig?.updated_at ?? null,
          updated_by: activeConfig?.updated_by ?? null,
          decision_rationale: activeConfig?.decision_rationale ?? null,
          available_variants: availableVariants,
          history,
        });
        return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
      }

      if (method === "GET" && pathname === "/api/internal/creem/history") {
        const limitRaw = Number(url.searchParams.get("limit") ?? 12);
        const history = await repo.listPricingHistory(Number.isFinite(limitRaw) ? limitRaw : 12);
        return Response.json({ history }, { headers: { "Cache-Control": "no-store" } });
      }

      if (method === "POST" && pathname === "/api/internal/creem/apply-price") {
        let rawBody: unknown;
        try {
          rawBody = await request.json();
        } catch {
          return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
        }

        const parsedReq = ApplyPriceRequest.safeParse(rawBody);
        if (!parsedReq.success) {
          return Response.json(
            { error: "invalid_apply_price_request", details: parsedReq.error.flatten() },
            { status: 400 },
          );
        }

        const responsePayload = await applyActivePrice(parsedReq.data);
        return Response.json(responsePayload, { headers: { "Cache-Control": "no-store" } });
      }

      if (method === "POST" && pathname === "/api/internal/creem/sync") {
        if (!creem.isConfigured) {
          return Response.json(
            { error: "CREEM_API_KEY (creem_test_...) must be configured to sync Creem test products." },
            { status: 503 },
          );
        }
        const targetExperimentId = url.searchParams.get("experiment_id");
        const force = url.searchParams.get("force") === "true";
        const experiments = await repo.listExperiments();
        const synced: Array<{ experiment_id: string; variant_id: string; creem_product_id: string }> = [];

        for (const exp of experiments) {
          if (targetExperimentId && exp.id !== targetExperimentId) {
            continue;
          }
          for (const variant of exp.variants) {
            if (!force && variant.creem_product_id) {
              continue;
            }
            const product = await creem.createProductForVariant(brandName, variant);
            await repo.setVariantCreemProductId(variant.id, product.id);
            synced.push({
              experiment_id: exp.id,
              variant_id: variant.id,
              creem_product_id: product.id,
            });
          }
        }

        return Response.json({
          creem_mode: "test",
          synced_count: synced.length,
          synced,
        });
      }

      if (method === "POST" && pathname === "/api/internal/sessions") {
        const input = parseSessionInput(await request.json());
        const session = await repo.createSession(input);
        return Response.json(
          {
            session_token: session.token,
            experiment_id: session.experiment_id,
            variant_id: session.variant_id,
            run_id: session.run_id,
            header_name: SESSION_HEADER,
            header_value: session.token,
            cookie_name: SESSION_COOKIE,
            cookie_value: session.token,
            warmup_url: `${baseUrl}/s/${session.token}`,
            public_url: baseUrl,
          },
          { status: 201 },
        );
      }

      if (method === "GET" && pathname === "/api/internal/purchases") {
        const experimentId = url.searchParams.get("experiment_id") ?? undefined;
        const verifiedOnly = url.searchParams.get("verified") === "true";
        return Response.json(await repo.listPurchases({ experimentId, verifiedOnly }));
      }
    }

    return Response.json({ error: "not_found" }, { status: 404 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal server error";
    return Response.json({ error: message }, { status: 500 });
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleMockRequest(request, env);
  },
} satisfies ExportedHandler<Env>;
