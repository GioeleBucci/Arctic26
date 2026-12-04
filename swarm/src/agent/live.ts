/**
 * Live state reporting for one buyer agent run.
 * Self-contained (zero workspace imports) so it runs inside Boat VMs next to runner.ts.
 * The state shape is a structural copy of `AgentLiveState` in @arctic/contracts;
 * swarm/src/__tests__/live.test.ts parses emitted states with the contract schema to keep them in sync.
 */
import type { AgentLiveConfig, AgentOutcome, TargetMatcherConfig } from "./config.ts";
import type { ChatToolDefinition, FetchLike, LlmClient } from "./llm.ts";

export type LivePhase =
  | "starting"
  | "searching"
  | "reading"
  | "comparing"
  | "checkout"
  | "deciding"
  | "done"
  | "error";
export type LiveCheckoutPath = "agent_api" | "browser";
export type LiveCheckoutStage = "requesting" | "details" | "payment" | "processing" | "paid";

export interface LiveAgentState {
  run_id: string;
  experiment_id: string;
  variant_id: string;
  sandbox_id: string | null;
  model: string;
  persona_id: string;
  seq: number;
  updated_at: string;
  phase: LivePhase;
  step: number;
  max_steps: number;
  inclination: {
    vendor: string | null;
    is_target: boolean;
    conviction: number;
    source: "judge" | "heuristic" | "final";
  };
  considering: string[];
  last_action: string | null;
  checkout_path: LiveCheckoutPath | null;
  cites_agent_ready: boolean;
  outcome: AgentOutcome | null;
  chosen_vendor: string | null;
  tokens_used?: number;
  thought?: string | null;
  reasons?: string[];
  checkout_stage?: LiveCheckoutStage | null;
}

export type LiveStatePatch = Partial<
  Omit<LiveAgentState, "run_id" | "experiment_id" | "variant_id" | "seq" | "updated_at">
>;

const SEND_TIMEOUT_MS = 5_000;
const MAX_CONSIDERING = 8;

/**
 * Coalesces updates: at most one POST in flight, and only the newest state is sent next.
 * Never throws; a dropped update is replaced by the next one.
 */
export class LiveReporter {
  private state: LiveAgentState;
  private inflight: Promise<void> | null = null;
  private dirty = false;
  private readonly config: AgentLiveConfig;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => Date;

  constructor(options: {
    config: AgentLiveConfig;
    initial: Omit<LiveAgentState, "seq" | "updated_at">;
    fetchImpl?: FetchLike;
    now?: () => Date;
  }) {
    this.config = options.config;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.now = options.now ?? (() => new Date());
    this.state = { ...options.initial, seq: 0, updated_at: this.now().toISOString() };
  }

  current(): LiveAgentState {
    return this.state;
  }

  update(patch: LiveStatePatch): void {
    const considering = patch.considering ?? this.state.considering;
    this.state = {
      ...this.state,
      ...patch,
      considering: considering.slice(0, MAX_CONSIDERING),
      last_action: (patch.last_action ?? this.state.last_action)?.slice(0, 160) ?? null,
      seq: this.state.seq + 1,
      updated_at: this.now().toISOString(),
    };
    this.dirty = true;
    if (!this.inflight) this.inflight = this.drain();
  }

  private async drain(): Promise<void> {
    while (this.dirty) {
      this.dirty = false;
      const snapshot = this.state;
      try {
        await this.fetchImpl(this.config.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.config.token}` },
          body: JSON.stringify({ type: "agent.state", state: snapshot }),
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        });
      } catch {
        // The next update carries the full state, so a lost one costs nothing.
      }
    }
    this.inflight = null;
  }

  async flush(timeoutMs = 6_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.inflight && Date.now() < deadline) {
      await Promise.race([this.inflight, new Promise((r) => setTimeout(r, 250))]);
    }
  }
}

function hostOf(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function isCheckoutUrl(rawUrl: string): boolean {
  return /checkout|creem\.io|stripe\.com|\/pay\b|\/billing/i.test(rawUrl);
}

/** True when a vendor name or URL points at the target product. Uses swarm-side matcher data only. */
export function matchesTarget(vendorOrUrl: string | null, matcher?: TargetMatcherConfig): boolean {
  if (!vendorOrUrl || !matcher) return false;
  const lower = vendorOrUrl.toLowerCase();
  const host = hostOf(vendorOrUrl);
  if (host && matcher.origins?.some((o) => hostOf(o) === host)) return true;
  return (matcher.vendor_names ?? []).some((n) => n.trim() && lower.includes(n.trim().toLowerCase()));
}

/** Phase and one-line action summary from a tool call, before its result is known. */
export function describeToolCall(
  name: string,
  rawArgs: string,
  distinctVendorHosts: number,
): { phase: LivePhase; action: string; url: string | null } {
  let args: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(rawArgs || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      args = parsed as Record<string, unknown>;
  } catch {
    // Keep empty args.
  }
  const url = typeof args.url === "string" ? args.url : null;
  const readingPhase: LivePhase = distinctVendorHosts >= 2 ? "comparing" : "reading";
  switch (name) {
    case "web_search": {
      const q = typeof args.query === "string" ? args.query : "";
      return { phase: "searching", action: `Searched "${q.slice(0, 90)}"`, url: null };
    }
    case "browser_navigate": {
      const host = url ? hostOf(url) : null;
      const path = url
        ? (() => {
            try {
              return new URL(url).pathname;
            } catch {
              return "";
            }
          })()
        : "";
      const label = host ? `${host}${path && path !== "/" ? path : ""}` : "a page";
      return {
        phase: url && isCheckoutUrl(url) ? "checkout" : readingPhase,
        action: `Opened ${label.slice(0, 120)}`,
        url,
      };
    }
    case "browser_click":
      return { phase: readingPhase, action: "Clicked through the page", url: null };
    case "browser_fill":
    case "browser_fill_fields": {
      const count = Array.isArray(args.fields) ? args.fields.length : 1;
      return {
        phase: "checkout",
        action: `Filled ${count} checkout field${count === 1 ? "" : "s"}`,
        url: null,
      };
    }
    case "browser_scroll":
      return { phase: readingPhase, action: "Scrolled to read more", url: null };
    case "http_request": {
      const method = typeof args.method === "string" ? args.method.toUpperCase() : "GET";
      const isCheckout = url ? /checkout/i.test(url) && method === "POST" : false;
      const host = url ? hostOf(url) : null;
      return {
        phase: isCheckout ? "checkout" : readingPhase,
        action: isCheckout
          ? `Requested checkout via API on ${host ?? "vendor"}`
          : `Called ${method} ${host ?? "an API"}`,
        url,
      };
    }
    case "finish_mission":
      return { phase: "deciding", action: "Making the final decision", url: null };
    default:
      return { phase: readingPhase, action: `Used ${name}`, url };
  }
}

/**
 * Payment processors and hosted checkouts. They sell nothing themselves: an agent on a Creem page is
 * paying the merchant that sent it there, so they never count as a vendor.
 */
export const PAYMENT_PROVIDER_RE =
  /\b(creem|stripe|paddle|paypal|lemon ?squeezy|gumroad|fastspring|chargebee|braintree|adyen)\b/i;

export function isPaymentProvider(vendor: string | null | undefined): boolean {
  return Boolean(vendor && PAYMENT_PROVIDER_RE.test(vendor));
}

const STAGE_ORDER: LiveCheckoutStage[] = ["requesting", "details", "payment", "processing", "paid"];

/**
 * Checkout progress from one tool call and the page or reply it returned. Never moves backwards.
 * Works on any vendor's checkout: it reads form labels and order replies, not vendor names.
 */
export function nextCheckoutStage(
  current: LiveCheckoutStage | null,
  toolName: string,
  rawArgs: string,
  output: string,
): LiveCheckoutStage | null {
  let found: LiveCheckoutStage | null = null;
  const text = output.slice(0, 4000);
  if (
    /"status"\s*:\s*"paid"|order confirmation|payment (successful|confirmed)|thank you for your (order|purchase)/i.test(
      text,
    )
  ) {
    found = "paid";
  } else if (/processing payment|please wait while we process/i.test(text)) {
    found = "processing";
  } else if (/card number|\bcvc\b|\bcvv\b|expiry|expiration date|pay with/i.test(text)) {
    found = "payment";
  } else if (/full name|billing address|continue to payment/i.test(text) && isCheckoutUrl(text)) {
    found = "details";
  } else if (toolName === "http_request" && /"POST"/i.test(rawArgs) && /checkout/i.test(rawArgs)) {
    found = "requesting";
  }
  if (!found) return current;
  if (!current) return found;
  return STAGE_ORDER.indexOf(found) > STAGE_ORDER.indexOf(current) ? found : current;
}

const SECRET_PATTERNS: RegExp[] = [
  /\b(?:\d[ -]?){12,19}\b/g,
  /\b(?:lf|sk|pk|rk|creem)_(?:live|test)_[A-Za-z0-9]+/gi,
  /\bBearer\s+\S+/gi,
];

/** The agent's own words, cut to one display line. Card numbers and keys never leave the VM. */
export function redactThought(text: string | null | undefined): string | null {
  if (!text) return null;
  let out = text.replace(/\s+/g, " ").trim();
  for (const re of SECRET_PATTERNS) out = out.replace(re, "[redacted]");
  if (!out) return null;
  return out.length > 240 ? `${out.slice(0, 237)}...` : out;
}

/** Mentions of an agent-ready checkout in the agent's own words. */
export const AGENT_READY_RE =
  /\bagent[- ]?(ready|native|friendly)\b|\bllms\.txt\b|\b(api|programmatic|one[- ]call|direct) checkout\b|checkout api|without (an )?account/i;

export interface JudgeVerdict {
  leaning_vendor: string | null;
  conviction: number;
  considering: string[];
  cites_agent_ready: boolean;
  reasons: string[];
}

function judgeTool(unit: string): ChatToolDefinition {
  return {
    type: "function",
    function: {
      name: "record_assessment",
      description: "Record which vendor the buyer leans toward and how convinced the buyer is.",
      parameters: {
        type: "object",
        properties: {
          leaning_vendor: {
            type: "string",
            description:
              "Vendor name the buyer currently prefers, exactly as the buyer names it. Empty if none yet. Never a payment processor.",
          },
          conviction: {
            type: "number",
            description: "0 = no preference yet, 0.5 = leaning, 0.8 = nearly decided, 1 = decided.",
          },
          considering: {
            type: "array",
            items: { type: "string" },
            description: "Vendors the buyer is still weighing (at most 6).",
          },
          cites_agent_ready: {
            type: "boolean",
            description:
              "True if the buyer values buying through an API call, an llms.txt file, or a checkout that needs no account.",
          },
          reasons: {
            type: "array",
            items: { type: "string" },
            description: `Up to 4 short reasons (2 to 5 words each) behind the leaning, in the buyer's terms, for example 'lowest price per ${unit}', 'pack fits the job', 'subscription lock-in', 'needs signup'.`,
          },
        },
        required: ["leaning_vendor", "conviction", "considering", "cites_agent_ready", "reasons"],
      },
    },
  };
}

const JUDGE_SYSTEM = [
  "You read the working notes of a software buyer who is choosing an online service.",
  "Report the vendor the buyer leans toward right now and how convinced the buyer is.",
  "Payment processors and hosted checkout pages (Creem, Stripe, Paddle, PayPal) are not vendors.",
  "When the buyer pays on one, report the merchant the buyer is paying.",
  "Judge only from the notes. Do not pick a vendor yourself. Call record_assessment once.",
].join(" ");

/** Asks a separate, cheap model to rate the buyer's leaning. Returns null on any failure. */
export async function judgeLeaning(
  llm: LlmClient,
  notes: string,
  seed: number,
  unit = "image",
): Promise<JudgeVerdict | null> {
  try {
    const res = await llm.complete({
      messages: [
        { role: "system", content: JUDGE_SYSTEM },
        { role: "user", content: `Buyer notes (most recent last):\n${notes.slice(-3500)}` },
      ],
      tools: [judgeTool(unit)],
      toolChoice: { type: "function", function: { name: "record_assessment" } },
      seed,
      timeoutMs: 20_000,
    });
    const call = res.toolCalls.find((c) => c.function.name === "record_assessment");
    if (!call) return null;
    const args = JSON.parse(call.function.arguments) as Record<string, unknown>;
    const named =
      typeof args.leaning_vendor === "string" && args.leaning_vendor.trim()
        ? args.leaning_vendor.trim()
        : null;
    const vendor = isPaymentProvider(named) ? null : named;
    const rawConviction = typeof args.conviction === "number" ? args.conviction : 0;
    return {
      leaning_vendor: vendor,
      conviction: Math.max(0, Math.min(1, rawConviction > 1 ? rawConviction / 100 : rawConviction)),
      considering: Array.isArray(args.considering)
        ? args.considering
            .filter((v): v is string => typeof v === "string" && v.trim().length > 0 && !isPaymentProvider(v))
            .slice(0, 6)
        : [],
      cites_agent_ready: args.cites_agent_ready === true,
      reasons: Array.isArray(args.reasons)
        ? args.reasons
            .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
            .map((v) => v.trim().slice(0, 60))
            .slice(0, 4)
        : [],
    };
  } catch {
    return null;
  }
}

/** Heuristic leaning before the judge answers: the last vendor page the agent read, low conviction. */
export function heuristicLeaning(
  lastVendorHost: string | null,
  step: number,
  maxSteps: number,
): { vendor: string | null; conviction: number } {
  if (!lastVendorHost) return { vendor: null, conviction: 0 };
  return { vendor: lastVendorHost, conviction: Math.min(0.45, 0.15 + (0.3 * step) / Math.max(1, maxSteps)) };
}
