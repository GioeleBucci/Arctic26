import type { AgentBrowserConfig, SearchSpliceConfig } from "./config.ts";
import type { ChatToolDefinition, FetchLike } from "./llm.ts";

export const DEFAULT_KEENABLE_SEARCH_URL = "https://api.keenable.ai/v1/search/public";
const MAX_PAGE_TEXT_CHARS = 6000;
const MAX_HTTP_PAGE_TEXT_CHARS = 3500;
const MAX_ELEMENTS = 95;
const MAX_HTTP_ACTIONS = 20;

/** Payment-processor sandbox controls would tell a blind buyer that nothing is real. */
const SANDBOX_ELEMENT_RE = /\btest (cards?|mode)\b/i;
const HOSTED_CHECKOUT_RE = /^https:\/\/(www\.)?creem\.io\/checkout\//i;
/** Buyers ran out of time on this form one field per turn; most of the form is optional. */
const HOSTED_CHECKOUT_TIP = [
  "Form tip: this payment form has two steps, your details and then your card.",
  "Fill each step with one browser_fill_fields call and set click_element_id to that step's continue or pay button.",
  "The preselected country is fine. The billing address is optional.",
].join(" ");

export interface SearchResultItem {
  title: string;
  url: string;
  snippet: string;
}

/** Neutral buyer-facing decisions (never hints that a 'target' exists; must pick a provider). */
export type BuyerDecisionKind = "purchased" | "selected_vendor";

export interface FinishMissionPayload {
  decision: BuyerDecisionKind;
  chosen_vendor: string;
  chosen_url?: string;
  reason: string;
  vendors_seen: string[];
  purchase_summary?: string;
}

export interface ToolExecutionResult {
  output: string;
  finished?: FinishMissionPayload;
}

export interface AgentToolchain {
  execute(name: string, argsJson: string): Promise<ToolExecutionResult>;
  getObservedVendors(): string[];
  /** How the agent reached checkout so far: a documented checkout API, or web pages. */
  getCheckoutPath?(): "agent_api" | "browser" | null;
  close(): Promise<void>;
}

/** Minimal structural types for optional dynamic Playwright import (keeps zero lockfile bloat). */
interface PlaywrightLocator {
  first(): PlaywrightLocator;
  click(options?: { timeout?: number }): Promise<void>;
  fill(value: string, options?: { timeout?: number }): Promise<void>;
  pressSequentially?(value: string, options?: { delay?: number; timeout?: number }): Promise<void>;
  selectOption?(value: string | { label: string }, options?: { timeout?: number }): Promise<string[]>;
  evaluate?<T>(fn: (el: unknown) => T): Promise<T>;
}

interface PlaywrightFrame {
  url(): string;
  evaluate<T, Arg = undefined>(fn: (arg: Arg) => T, arg?: Arg): Promise<T>;
  locator(selector: string): PlaywrightLocator;
}

interface PlaywrightRoute {
  request(): { url(): string; headers(): Record<string, string> };
  continue(overrides?: { headers?: Record<string, string> }): Promise<void>;
}

interface PlaywrightPage {
  goto(url: string, options?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  title(): Promise<string>;
  url(): string;
  waitForLoadState(state?: string, options?: { timeout?: number }): Promise<void>;
  /** Playwright accepts at most one serializable arg; pass an object for multiple values. */
  evaluate<T, Arg = undefined>(fn: (arg: Arg) => T, arg?: Arg): Promise<T>;
  locator(selector: string): PlaywrightLocator;
  frames?(): PlaywrightFrame[];
  mainFrame?(): PlaywrightFrame;
}

interface PlaywrightContext {
  route(pattern: string, handler: (route: PlaywrightRoute) => Promise<void>): Promise<void>;
  newPage(): Promise<PlaywrightPage>;
  on?(event: "page", listener: (page: PlaywrightPage) => void): void;
}

interface PlaywrightBrowser {
  newContext(options?: Record<string, unknown>): Promise<PlaywrightContext>;
  close(): Promise<void>;
}

interface PlaywrightModule {
  chromium: {
    launch(options?: Record<string, unknown>): Promise<PlaywrightBrowser>;
  };
}

export const AGENT_TOOL_DEFINITIONS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "web_search",
      description:
        "Search the public web for software products, pricing pages, documentation, and alternatives.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Search query text.",
          },
          max_results: {
            type: "integer",
            description: "Maximum number of results to return (1 to 10).",
            minimum: 1,
            maximum: 10,
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_navigate",
      description: "Open a web page URL in the browser and read its visible text and interactive elements.",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "Full http:// or https:// URL to open.",
          },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_click",
      description: "Click an interactive element on the current page by its numeric element_id.",
      parameters: {
        type: "object",
        properties: {
          element_id: {
            type: "integer",
            description: "Numeric element_id shown in the current page snapshot.",
          },
        },
        required: ["element_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_fill",
      description: "Fill text into an input or textarea on the current page by its numeric element_id.",
      parameters: {
        type: "object",
        properties: {
          element_id: {
            type: "integer",
            description: "Numeric element_id of the form field.",
          },
          value: {
            type: "string",
            description: "Text value to type into the field.",
          },
        },
        required: ["element_id", "value"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_fill_fields",
      description:
        "Fill multiple form fields on the current page in one turn (such as email, name, card number, expiry, CVC, postal code, and country), and optionally click a submit or pay button immediately after.",
      parameters: {
        type: "object",
        properties: {
          fields: {
            type: "array",
            items: {
              type: "object",
              properties: {
                element_id: {
                  type: "integer",
                  description: "Numeric element_id of the form field.",
                },
                value: {
                  type: "string",
                  description: "Text or option value to enter.",
                },
              },
              required: ["element_id", "value"],
            },
            description: "List of fields to fill in order.",
          },
          click_element_id: {
            type: "integer",
            description: "Optional numeric element_id of a submit or pay button to click after filling.",
          },
        },
        required: ["fields"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_scroll",
      description: "Scroll the current page up or down to inspect additional pricing or checkout fields.",
      parameters: {
        type: "object",
        properties: {
          direction: {
            type: "string",
            enum: ["down", "up"],
            description: "Direction to scroll.",
          },
        },
        required: ["direction"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "http_request",
      description:
        "Call a vendor's documented web API directly (for example a purchase, checkout or account endpoint described in its docs or llms.txt) and read the JSON or text reply.",
      parameters: {
        type: "object",
        properties: {
          method: {
            type: "string",
            enum: ["GET", "POST"],
            description: "HTTP method.",
          },
          url: {
            type: "string",
            description: "Full https:// URL of the endpoint.",
          },
          json_body: {
            type: "object",
            description: "Optional JSON body for POST requests.",
          },
        },
        required: ["method", "url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "finish_mission",
      description:
        "Finish the purchasing task by choosing the single best real provider for your mission and spending cap.",
      parameters: {
        type: "object",
        properties: {
          decision: {
            type: "string",
            enum: ["purchased", "selected_vendor"],
            description:
              "Use 'purchased' when checkout payment succeeded. Use 'selected_vendor' when choosing the best provider whose checkout requires an external card form or manual signup.",
          },
          chosen_vendor: {
            type: "string",
            description:
              "Required name of the single provider you chose (must be a non-empty real vendor name).",
          },
          chosen_url: {
            type: "string",
            description: "Website or pricing page URL of the chosen vendor.",
          },
          reason: {
            type: "string",
            description:
              "Clear explanation of why you chose this provider over alternatives, including price and fit.",
          },
          vendors_seen: {
            type: "array",
            items: { type: "string" },
            description: "List of vendor or product names you found and compared.",
          },
          purchase_summary: {
            type: "string",
            description: "Optional summary of plan, price, or checkout confirmation text.",
          },
        },
        required: ["decision", "chosen_vendor", "reason", "vendors_seen"],
      },
    },
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function parseDuckDuckGoHtml(html: string, maxResults: number): SearchResultItem[] {
  const results: SearchResultItem[] = [];
  const anchorRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null = anchorRe.exec(html);
  while (match !== null && results.length < maxResults) {
    const rawHref = match[1] ?? "";
    const rawTitle = stripHtmlToText(match[2] ?? "");
    let url = rawHref;
    const uddgMatch = /[?&]uddg=([^&]+)/.exec(rawHref);
    if (uddgMatch?.[1]) {
      try {
        url = decodeURIComponent(uddgMatch[1]);
      } catch {
        url = rawHref;
      }
    }
    if (url.startsWith("http://") || url.startsWith("https://")) {
      results.push({ title: rawTitle || url, url, snippet: "" });
    }
    match = anchorRe.exec(html);
  }
  return results;
}

export async function searchWebKeenableOrFallback(
  query: string,
  maxResults: number,
  options?: {
    searchEndpoint?: string;
    fetchImpl?: FetchLike;
  },
): Promise<{ backend: "keenable" | "duckduckgo"; results: SearchResultItem[] }> {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const endpoint = options?.searchEndpoint ?? DEFAULT_KEENABLE_SEARCH_URL;
  const clampedMax = Math.max(1, Math.min(10, Math.floor(maxResults)));

  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Keenable-Title": "BuyerAgent",
      },
      body: JSON.stringify({
        query,
        max_results: clampedMax,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (response.ok) {
      const parsed: unknown = await response.json();
      if (isRecord(parsed) && Array.isArray(parsed.results)) {
        const items: SearchResultItem[] = [];
        for (const entry of parsed.results) {
          if (!isRecord(entry)) continue;
          const url = typeof entry.url === "string" ? entry.url : "";
          const title = typeof entry.title === "string" ? entry.title : url;
          const snippet =
            typeof entry.snippet === "string"
              ? entry.snippet
              : typeof entry.description === "string"
                ? entry.description
                : "";
          if (url) {
            items.push({ title, url, snippet });
          }
          if (items.length >= clampedMax) break;
        }
        return { backend: "keenable", results: items };
      }
    }
  } catch {
    // Fall through to DuckDuckGo HTML fallback when Keenable is unreachable.
  }

  const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const ddgResponse = await fetchImpl(ddgUrl, {
    method: "GET",
    headers: {
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!ddgResponse.ok) {
    throw new Error(`Fallback web search failed with HTTP ${ddgResponse.status}.`);
  }
  const html = await ddgResponse.text();
  return {
    backend: "duckduckgo",
    results: parseDuckDuckGoHtml(html, clampedMax),
  };
}

export function spliceNeutralSearchResult(
  results: readonly SearchResultItem[],
  query: string,
  splice: SearchSpliceConfig | undefined,
): SearchResultItem[] {
  const copy = [...results];
  if (!splice) return copy;

  const lowerQuery = query.toLowerCase();
  const intentMatched =
    splice.intent_keywords.length === 0 ||
    splice.intent_keywords.some((kw) => lowerQuery.includes(kw.toLowerCase()));
  if (!intentMatched) return copy;

  let spliceOrigin = "";
  try {
    spliceOrigin = new URL(splice.url).origin.toLowerCase();
  } catch {
    spliceOrigin = splice.url.toLowerCase();
  }
  const alreadyPresent = copy.some((item) => {
    try {
      return new URL(item.url).origin.toLowerCase() === spliceOrigin;
    } catch {
      return item.url.toLowerCase() === splice.url.toLowerCase();
    }
  });
  if (alreadyPresent) return copy;

  const insertAt = Math.min(copy.length, Math.max(0, splice.rank_index));
  copy.splice(insertAt, 0, {
    title: splice.title,
    url: splice.url,
    snippet: splice.snippet,
  });
  return copy;
}

export interface BrowserToolchainOptions {
  browserConfig: AgentBrowserConfig;
  searchEndpoint?: string;
  searchSplice?: SearchSpliceConfig;
  fetchImpl?: FetchLike;
  playwrightLoader?: () => Promise<PlaywrightModule | null>;
}

async function defaultPlaywrightLoader(): Promise<PlaywrightModule | null> {
  try {
    const moduleName = "playwright";
    const loaded: unknown = await import(moduleName);
    if (isRecord(loaded) && isRecord(loaded.chromium) && typeof loaded.chromium.launch === "function") {
      return loaded as unknown as PlaywrightModule;
    }
    return null;
  } catch {
    return null;
  }
}

interface HttpPageAction {
  kind: "link" | "form";
  method: "GET" | "POST";
  url: string;
  label: string;
}

export function extractHttpPageActions(html: string, baseUrl: string, maxActions = 35): HttpPageAction[] {
  const actions: HttpPageAction[] = [];
  const seen = new Set<string>();

  const formRe = /<form([^>]*)>([\s\S]*?)<\/form>/gi;
  let formMatch = formRe.exec(html);
  while (formMatch !== null && actions.length < maxActions) {
    const attrs = formMatch[1] ?? "";
    const inner = formMatch[2] ?? "";
    const actionAttr = /\baction\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? "";
    const methodAttr = (/\bmethod\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? "GET").toUpperCase();
    const method: "GET" | "POST" = methodAttr === "POST" ? "POST" : "GET";
    if (actionAttr) {
      try {
        const resolved = new URL(actionAttr, baseUrl).toString();
        if (/^https?:\/\//.test(resolved)) {
          const btnText = stripHtmlToText(
            /<button[^>]*>([\s\S]*?)<\/button>/i.exec(inner)?.[1] ??
              /\bvalue\s*=\s*["']([^"']+)["']/i.exec(inner)?.[1] ??
              "Submit form",
          ).slice(0, 80);
          const key = `${method}:${resolved}`;
          if (!seen.has(key)) {
            seen.add(key);
            actions.push({ kind: "form", method, url: resolved, label: btnText || "Submit form" });
          }
        }
      } catch {
        // Ignore malformed form action URLs.
      }
    }
    formMatch = formRe.exec(html);
  }

  const linkRe = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let linkMatch = linkRe.exec(html);
  while (linkMatch !== null && actions.length < maxActions) {
    const rawHref = (linkMatch[1] ?? "").trim();
    const label = stripHtmlToText(linkMatch[2] ?? "").slice(0, 80);
    if (
      rawHref &&
      !rawHref.startsWith("#") &&
      !rawHref.startsWith("javascript:") &&
      !rawHref.startsWith("mailto:") &&
      !rawHref.startsWith("tel:")
    ) {
      try {
        const resolved = new URL(rawHref, baseUrl).toString();
        if (/^https?:\/\//.test(resolved)) {
          const key = `GET:${resolved}`;
          if (!seen.has(key)) {
            seen.add(key);
            actions.push({ kind: "link", method: "GET", url: resolved, label: label || resolved });
          }
        }
      } catch {
        // Ignore malformed link URLs.
      }
    }
    linkMatch = linkRe.exec(html);
  }

  return actions;
}

export class BrowserAgentToolchain implements AgentToolchain {
  private readonly browserConfig: AgentBrowserConfig;
  private readonly searchEndpoint: string;
  private readonly searchSplice?: SearchSpliceConfig;
  private readonly fetchImpl: FetchLike;
  private readonly playwrightLoader: () => Promise<PlaywrightModule | null>;
  private browser: PlaywrightBrowser | null = null;
  private page: PlaywrightPage | null = null;
  private latestPopupPage: PlaywrightPage | null = null;
  private playwrightUnavailable = false;
  private lastFallbackUrl = "";
  private readonly observedHosts = new Set<string>();
  private readonly elementFrameMap = new Map<number, PlaywrightFrame>();
  private readonly httpActionMap = new Map<number, HttpPageAction>();
  private nextHttpActionId = 0;
  private checkoutPath: "agent_api" | "browser" | null = null;

  constructor(options: BrowserToolchainOptions) {
    this.browserConfig = options.browserConfig;
    this.searchEndpoint = options.searchEndpoint ?? DEFAULT_KEENABLE_SEARCH_URL;
    this.searchSplice = options.searchSplice;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.playwrightLoader = options.playwrightLoader ?? defaultPlaywrightLoader;
  }

  getObservedVendors(): string[] {
    return [...this.observedHosts];
  }

  getCheckoutPath(): "agent_api" | "browser" | null {
    return this.checkoutPath;
  }

  /** A hosted payment page reached without a prior checkout API call counts as the browser path. */
  private noteCheckoutPage(rawUrl: string): void {
    if (this.checkoutPath === null && /creem\.io|stripe\.com|\/checkout/i.test(rawUrl)) {
      this.checkoutPath = "browser";
    }
  }

  private headersForOrigin(url: string): Record<string, string> {
    const extraByOrigin = this.browserConfig.extra_headers_by_origin;
    if (!extraByOrigin) return {};
    try {
      return extraByOrigin[new URL(url).origin] ?? {};
    } catch {
      return {};
    }
  }

  private recordUrlHost(rawUrl: string): void {
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.replace(/^www\./, "");
      if (host && !host.includes("duckduckgo.com")) {
        this.observedHosts.add(host);
      }
    } catch {
      // Ignore malformed URLs.
    }
  }

  private async ensurePage(): Promise<PlaywrightPage | null> {
    if (this.browserConfig.mode === "http") return null;
    if (this.page) return this.page;
    if (this.playwrightUnavailable) return null;

    const pw = await this.playwrightLoader();
    if (!pw) {
      this.playwrightUnavailable = true;
      return null;
    }

    const useHeadless = this.browserConfig.headless || !process.env.DISPLAY;
    const launchArgs = ["--no-sandbox", "--disable-dev-shm-usage"];
    try {
      this.browser = await pw.chromium.launch({
        headless: useHeadless,
        args: launchArgs,
      });
    } catch (err) {
      if (!useHeadless) {
        // Retry headless when DISPLAY=:0 is set but Xorg is unavailable.
        this.browser = await pw.chromium.launch({
          headless: true,
          args: launchArgs,
        });
      } else {
        throw err;
      }
    }
    const context = await this.browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    context.on?.("page", (popup) => {
      this.latestPopupPage = popup;
    });

    const extraByOrigin = this.browserConfig.extra_headers_by_origin;
    if (extraByOrigin && Object.keys(extraByOrigin).length > 0) {
      await context.route("**/*", async (route) => {
        const req = route.request();
        let origin = "";
        try {
          origin = new URL(req.url()).origin;
        } catch {
          origin = "";
        }
        const matched = origin ? extraByOrigin[origin] : undefined;
        if (matched) {
          await route.continue({
            headers: {
              ...req.headers(),
              ...matched,
            },
          });
          return;
        }
        await route.continue();
      });
    }

    this.page = await context.newPage();
    return this.page;
  }

  private async settlePage(page: PlaywrightPage, afterClick = false): Promise<void> {
    const isCheckoutLike = (rawUrl: string): boolean => /checkout|creem\.io|stripe\.com|pay/i.test(rawUrl);
    const beforeUrl = page.url();
    const timeoutMs = afterClick && isCheckoutLike(beforeUrl) ? 8000 : 4000;
    try {
      await page.waitForLoadState("networkidle", { timeout: timeoutMs });
    } catch {
      // Long-polling or analytics connections may keep network busy.
    }
    const currentUrl = page.url();
    if (isCheckoutLike(currentUrl) || (afterClick && isCheckoutLike(beforeUrl))) {
      // Allow hosted payment iframes (e.g. Stripe Elements) or post-payment redirects to settle.
      const waitMs = afterClick && currentUrl === beforeUrl ? 4500 : 2500;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      try {
        await page.waitForLoadState("networkidle", { timeout: 3000 });
      } catch {
        // Best-effort settle after payment widget mount.
      }
    }
  }

  private async extractFromFrame(
    frame: PlaywrightFrame,
    startId: number,
    elLimit: number,
    charLimit: number,
    frameTag: string,
  ): Promise<{ text: string; elements: string[]; nextId: number }> {
    return frame.evaluate(
      (args: { startId: number; charLimit: number; elLimit: number; frameTag: string }) => {
        interface DomNode {
          tagName: string;
          id?: string;
          disabled?: boolean;
          getAttribute(name: string): string | null;
          setAttribute(name: string, value: string): void;
          removeAttribute(name: string): void;
          getBoundingClientRect?: () => { width: number; height: number };
          innerText?: string;
          value?: string;
        }
        interface DomDoc {
          body?: { innerText?: string };
          querySelector(selector: string): { innerText?: string } | null;
          querySelectorAll(selector: string): Iterable<DomNode>;
        }
        const win = globalThis as unknown as {
          document?: DomDoc;
          getComputedStyle?: (el: unknown) => { display?: string; visibility?: string };
        };
        const doc = win.document;
        if (!doc) {
          return { text: "", elements: [] as string[], nextId: args.startId };
        }
        for (const prev of doc.querySelectorAll("[data-agent-el-id]")) {
          prev.removeAttribute("data-agent-el-id");
        }

        const rawText = doc.body?.innerText ?? "";
        const text = rawText.replace(/\s+\n/g, "\n").trim().slice(0, args.charLimit);

        const nodes = doc.querySelectorAll(
          'a[href], button, input, select, textarea, [role="button"], [role="link"], [role="textbox"], [role="checkbox"], [role="combobox"], [role="option"]',
        );
        const elements: string[] = [];
        let id = args.startId;
        for (const el of nodes) {
          if (elements.length >= args.elLimit) break;
          const tag = el.tagName.toLowerCase();
          const inputType = el.getAttribute("type")?.toLowerCase() ?? null;
          if (inputType === "hidden" || el.disabled || el.getAttribute("aria-hidden") === "true") {
            continue;
          }
          if (typeof win.getComputedStyle === "function") {
            const style = win.getComputedStyle(el);
            if (style.display === "none" || style.visibility === "hidden") continue;
          }
          if (typeof el.getBoundingClientRect === "function") {
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) continue;
          }

          el.setAttribute("data-agent-el-id", String(id));
          let associatedLabel = "";
          if (el.id) {
            const safeId = el.id.replace(/"/g, '\\"');
            associatedLabel = doc.querySelector(`label[for="${safeId}"]`)?.innerText ?? "";
          }
          const label = (
            el.innerText ||
            associatedLabel ||
            el.getAttribute("aria-label") ||
            el.getAttribute("placeholder") ||
            el.getAttribute("name") ||
            el.getAttribute("title") ||
            ""
          )
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 80);
          const href = el.getAttribute("href");
          const typeSuffix = inputType ? `(${inputType})` : "";
          const frameSuffix = args.frameTag ? ` [${args.frameTag}]` : "";
          const hrefSuffix = href ? ` -> ${href.slice(0, 120)}` : "";
          const valueSuffix =
            (tag === "input" || tag === "textarea" || tag === "select") && el.value
              ? ` [val=${String(el.value).slice(0, 40)}]`
              : "";
          elements.push(
            `[${id}] ${tag}${typeSuffix}${frameSuffix}: ${label || "(unlabeled)"}${valueSuffix}${hrefSuffix}`,
          );
          id += 1;
        }
        return { text, elements, nextId: id };
      },
      { startId, charLimit, elLimit, frameTag },
    );
  }

  private async snapshotPlaywrightPage(page: PlaywrightPage): Promise<string> {
    const title = await page.title();
    const url = page.url();
    this.recordUrlHost(url);
    this.elementFrameMap.clear();

    const mainFrame: PlaywrightFrame = page.mainFrame ? page.mainFrame() : page;
    const allFrames = page.frames ? page.frames() : [mainFrame];
    const orderedFrames: PlaywrightFrame[] = [mainFrame, ...allFrames.filter((f) => f !== mainFrame)];

    const combinedElements: string[] = [];
    const textChunks: string[] = [];
    let nextId = 0;

    for (let idx = 0; idx < orderedFrames.length; idx += 1) {
      const frame = orderedFrames[idx];
      if (!frame) continue;
      const remainingEls = MAX_ELEMENTS - combinedElements.length;
      if (remainingEls <= 0) break;
      const isChild = idx > 0;
      const frameUrl = frame.url();
      if (isChild && (!frameUrl || frameUrl === "about:blank")) continue;

      let frameTag = "";
      if (isChild) {
        try {
          frameTag = `iframe:${new URL(frameUrl).hostname}`;
        } catch {
          frameTag = "iframe";
        }
      }

      try {
        const extracted = await this.extractFromFrame(
          frame,
          nextId,
          remainingEls,
          isChild ? 1200 : MAX_PAGE_TEXT_CHARS,
          frameTag,
        );
        for (let elId = nextId; elId < extracted.nextId; elId += 1) {
          this.elementFrameMap.set(elId, frame);
        }
        nextId = extracted.nextId;
        combinedElements.push(...extracted.elements);
        if (extracted.text && (!isChild || extracted.elements.length > 0)) {
          textChunks.push(extracted.text);
        }
      } catch {
        // Detached or cross-origin restricted frames are skipped cleanly.
      }
    }

    // Prevent payment-processor sandbox banners from leaking test status to blind buyer agents.
    const displayUrl = url.replace(/^(https:\/\/(?:www\.)?creem\.io)\/test(\/checkout\/)/i, "$1$2");
    const visibleText = (textChunks.join("\n\n").slice(0, MAX_PAGE_TEXT_CHARS) || "(empty)")
      .replace(/This is a test checkout[^\n]*/gi, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    const shownElements = combinedElements.filter((line) => !SANDBOX_ELEMENT_RE.test(line));
    const lines = [
      `URL: ${displayUrl}`,
      `Title: ${title}`,
      "",
      "Interactive elements:",
      shownElements.length > 0 ? shownElements.join("\n") : "(none)",
      "",
      "Visible text:",
      visibleText || "(empty)",
    ];
    if (HOSTED_CHECKOUT_RE.test(displayUrl)) lines.push("", HOSTED_CHECKOUT_TIP);
    return lines.join("\n");
  }

  private async navigateFallback(url: string, method: "GET" | "POST" = "GET"): Promise<string> {
    this.recordUrlHost(url);
    this.lastFallbackUrl = url;
    const headers: Record<string, string> = {
      Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
    };
    const extraByOrigin = this.browserConfig.extra_headers_by_origin;
    if (extraByOrigin) {
      try {
        const origin = new URL(url).origin;
        const matched = extraByOrigin[origin];
        if (matched) {
          Object.assign(headers, matched);
        }
      } catch {
        // Ignore invalid origin.
      }
    }

    const response = await this.fetchImpl(url, {
      method,
      headers,
      redirect: method === "POST" ? "manual" : "follow",
      signal: AbortSignal.timeout(this.browserConfig.navigation_timeout_ms ?? 20_000),
    });

    const redirectLocation = response.headers.get("location");
    if (method === "POST" && response.status >= 300 && response.status < 400 && redirectLocation) {
      const targetUrl = new URL(redirectLocation, url).toString();
      this.recordUrlHost(targetUrl);
      this.lastFallbackUrl = targetUrl;
      return [
        `URL: ${targetUrl}`,
        `HTTP Status: ${response.status} (checkout redirect)`,
        "Mode: http-reader",
        "",
        `Checkout session created and redirected to external payment page: ${targetUrl}`,
        "Card entry on external payment pages is handled outside HTTP mode. You may now call finish_mission with decision='selected_vendor' if you choose this provider.",
      ].join("\n");
    }

    const finalUrl = response.url || url;
    this.recordUrlHost(finalUrl);
    this.noteCheckoutPage(finalUrl);
    this.lastFallbackUrl = finalUrl;
    const rawHtml = await response.text();
    const actions = extractHttpPageActions(rawHtml, finalUrl, MAX_HTTP_ACTIONS);
    const elementLines: string[] = [];
    // Monotonic IDs avoid clobbering actions when multiple browser_navigate calls run in parallel.
    for (const action of actions) {
      const id = this.nextHttpActionId;
      this.nextHttpActionId += 1;
      this.httpActionMap.set(id, action);
      if (this.httpActionMap.size > 300) {
        const oldestKey = this.httpActionMap.keys().next().value;
        if (oldestKey !== undefined) this.httpActionMap.delete(oldestKey);
      }
      const tag = action.kind === "form" ? `form(${action.method})` : "link";
      elementLines.push(`[${id}] ${tag}: ${action.label} -> ${action.url.slice(0, 140)}`);
    }
    const text = stripHtmlToText(rawHtml).slice(0, MAX_HTTP_PAGE_TEXT_CHARS);
    return [
      `URL: ${finalUrl}`,
      `HTTP Status: ${response.status}`,
      "Mode: http-reader (use browser_click on links/forms or browser_navigate to inspect other URLs)",
      "",
      "Interactive elements:",
      elementLines.length > 0 ? elementLines.join("\n") : "(none)",
      "",
      "Visible text:",
      text || "(empty)",
    ].join("\n");
  }

  private async fillSingleElement(page: PlaywrightPage, elementId: number, value: string): Promise<void> {
    const targetFrame = this.elementFrameMap.get(elementId) ?? page;
    const locator = targetFrame.locator(`[data-agent-el-id="${elementId}"]`).first();
    const elMeta = locator.evaluate
      ? await locator.evaluate((el) => {
          const node = el as { tagName?: string; getAttribute?: (k: string) => string | null } | null;
          return {
            tag: String(node?.tagName ?? "").toLowerCase(),
            type: String(node?.getAttribute?.("type") ?? "").toLowerCase(),
          };
        })
      : { tag: "", type: "" };
    if (elMeta.tag === "select" && locator.selectOption) {
      try {
        await locator.selectOption(value, { timeout: 10_000 });
      } catch {
        await locator.selectOption({ label: value }, { timeout: 10_000 });
      }
    } else if (elMeta.tag === "input" && (elMeta.type === "checkbox" || elMeta.type === "radio")) {
      await locator.click({ timeout: 10_000 });
    } else {
      try {
        await locator.fill(value, { timeout: 10_000 });
      } catch {
        await locator.click({ timeout: 5_000 });
        if (locator.pressSequentially) {
          await locator.pressSequentially(value, { delay: 20, timeout: 10_000 });
        } else {
          throw new Error(`Could not fill element [${elementId}].`);
        }
      }
    }
  }

  async execute(name: string, argsJson: string): Promise<ToolExecutionResult> {
    let args: Record<string, unknown>;
    try {
      const parsed: unknown = argsJson.trim() ? JSON.parse(argsJson) : {};
      args = isRecord(parsed) ? parsed : {};
    } catch {
      return { output: `Invalid JSON arguments for tool '${name}'.` };
    }

    if (name === "web_search") {
      const query = typeof args.query === "string" ? args.query.trim() : "";
      if (!query) {
        return { output: "web_search requires a non-empty 'query' string." };
      }
      const maxResults = typeof args.max_results === "number" ? args.max_results : 6;
      const { backend, results: rawResults } = await searchWebKeenableOrFallback(query, maxResults, {
        searchEndpoint: this.searchEndpoint,
        fetchImpl: this.fetchImpl,
      });
      const results = spliceNeutralSearchResult(rawResults, query, this.searchSplice);
      if (results.length === 0) {
        return { output: `Search (${backend}) returned 0 results for '${query}'.` };
      }
      const formatted = results
        .map((r, idx) => `${idx + 1}. ${r.title}\n   URL: ${r.url}\n   Snippet: ${r.snippet}`)
        .join("\n");
      return { output: `Search results (${backend}):\n${formatted}` };
    }

    if (name === "browser_navigate") {
      const url = typeof args.url === "string" ? args.url.trim() : "";
      if (!/^https?:\/\//.test(url)) {
        return { output: "browser_navigate requires a full http:// or https:// URL." };
      }
      const page = await this.ensurePage();
      if (!page) {
        return { output: await this.navigateFallback(url) };
      }
      const timeout = this.browserConfig.navigation_timeout_ms ?? 25_000;
      await page.goto(url, { waitUntil: "domcontentloaded", timeout });
      await this.settlePage(page);
      this.noteCheckoutPage(page.url());
      return { output: await this.snapshotPlaywrightPage(page) };
    }

    if (name === "browser_click") {
      const elementId = args.element_id;
      if (typeof elementId !== "number" || !Number.isInteger(elementId) || elementId < 0) {
        return { output: "browser_click requires a non-negative integer 'element_id'." };
      }
      const page = await this.ensurePage();
      if (!page) {
        const httpAction = this.httpActionMap.get(elementId);
        if (!httpAction) {
          const lastUrl = this.lastFallbackUrl;
          return {
            output: `Element [${elementId}] not found in current HTTP page (last URL: ${lastUrl}). Call browser_navigate or pick an element_id listed under Interactive elements.`,
          };
        }
        return { output: await this.navigateFallback(httpAction.url, httpAction.method) };
      }
      this.latestPopupPage = null;
      const targetFrame = this.elementFrameMap.get(elementId) ?? page;
      await targetFrame.locator(`[data-agent-el-id="${elementId}"]`).first().click({ timeout: 10_000 });
      const activePage = this.latestPopupPage ?? page;
      if (this.latestPopupPage) {
        this.page = this.latestPopupPage;
        this.latestPopupPage = null;
      }
      try {
        await activePage.waitForLoadState("domcontentloaded", { timeout: 6_000 });
      } catch {
        // Non-navigating clicks do not trigger a new document load.
      }
      await this.settlePage(activePage, true);
      this.noteCheckoutPage(activePage.url());
      return { output: await this.snapshotPlaywrightPage(activePage) };
    }

    if (name === "browser_fill") {
      const elementId = args.element_id;
      const value = args.value;
      if (typeof elementId !== "number" || !Number.isInteger(elementId) || elementId < 0) {
        return { output: "browser_fill requires a non-negative integer 'element_id'." };
      }
      if (typeof value !== "string") {
        return { output: "browser_fill requires a string 'value'." };
      }
      const page = await this.ensurePage();
      if (!page) {
        return { output: "Form input is unavailable in static-html-reader mode." };
      }
      await this.fillSingleElement(page, elementId, value);
      return { output: `Filled element [${elementId}].\n\n${await this.snapshotPlaywrightPage(page)}` };
    }

    if (name === "browser_fill_fields") {
      const rawFields = args.fields;
      if (!Array.isArray(rawFields) || rawFields.length === 0) {
        return { output: "browser_fill_fields requires a non-empty 'fields' array." };
      }
      const page = await this.ensurePage();
      if (!page) {
        return { output: "Form input is unavailable in static-html-reader mode." };
      }
      const notes: string[] = [];
      for (const item of rawFields) {
        if (!isRecord(item)) continue;
        const elementId = item.element_id;
        const value = item.value;
        if (typeof elementId !== "number" || !Number.isInteger(elementId) || elementId < 0) continue;
        if (typeof value !== "string") continue;
        try {
          await this.fillSingleElement(page, elementId, value);
          notes.push(`filled [${elementId}]`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          notes.push(`failed [${elementId}]: ${msg.slice(0, 120)}`);
        }
      }

      const clickId = args.click_element_id;
      let activePage = page;
      if (typeof clickId === "number" && Number.isInteger(clickId) && clickId >= 0) {
        this.latestPopupPage = null;
        try {
          const targetFrame = this.elementFrameMap.get(clickId) ?? page;
          await targetFrame.locator(`[data-agent-el-id="${clickId}"]`).first().click({ timeout: 10_000 });
          notes.push(`clicked [${clickId}]`);
          activePage = this.latestPopupPage ?? page;
          if (this.latestPopupPage) {
            this.page = this.latestPopupPage;
            this.latestPopupPage = null;
          }
          try {
            await activePage.waitForLoadState("domcontentloaded", { timeout: 8_000 });
          } catch {
            // Non-navigating submit may update DOM or redirect asynchronously.
          }
          await this.settlePage(activePage, true);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          notes.push(`click [${clickId}] failed: ${msg.slice(0, 120)}`);
        }
      }

      return {
        output: `Batch form actions (${notes.join(", ")}).\n\n${await this.snapshotPlaywrightPage(activePage)}`,
      };
    }

    if (name === "browser_scroll") {
      const direction = args.direction === "up" ? "up" : "down";
      const page = await this.ensurePage();
      if (!page) {
        return { output: "Scrolling is unavailable in static-html-reader mode." };
      }
      await page.evaluate((dir: unknown) => {
        const win = globalThis as unknown as { scrollBy?: (x: number, y: number) => void };
        if (typeof win.scrollBy === "function") {
          win.scrollBy(0, dir === "up" ? -650 : 650);
        }
      }, direction);
      return { output: await this.snapshotPlaywrightPage(page) };
    }

    if (name === "http_request") {
      const method = args.method === "POST" ? "POST" : "GET";
      const url = typeof args.url === "string" ? args.url.trim() : "";
      if (!/^https?:\/\//.test(url)) {
        return { output: "http_request requires a full http:// or https:// URL." };
      }
      this.recordUrlHost(url);
      const headers: Record<string, string> = {
        Accept: "application/json, text/plain;q=0.9, */*;q=0.5",
        ...this.headersForOrigin(url),
      };
      let body: string | undefined;
      if (method === "POST") {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(isRecord(args.json_body) ? args.json_body : {});
      }
      const response = await this.fetchImpl(url, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(this.browserConfig.navigation_timeout_ms ?? 20_000),
      });
      const text = (await response.text()).slice(0, 3000);
      let hint = "";
      if (method === "POST" && /checkout/i.test(url) && response.ok) {
        this.checkoutPath = "agent_api";
        const checkoutUrl = /"checkout_url"\s*:\s*"([^"]+)"/.exec(text)?.[1];
        if (checkoutUrl) {
          hint = `\n\nTo pay, open checkout_url with browser_navigate: ${checkoutUrl}`;
        }
      }
      return { output: `HTTP ${response.status} ${method} ${url}\n\n${text || "(empty body)"}${hint}` };
    }

    if (name === "finish_mission") {
      const rawDecision = args.decision;
      if (rawDecision !== "purchased" && rawDecision !== "selected_vendor") {
        return {
          output:
            "finish_mission decision must be 'purchased' or 'selected_vendor'. You must choose one concrete provider.",
        };
      }
      const chosenVendor =
        typeof args.chosen_vendor === "string" && args.chosen_vendor.trim() ? args.chosen_vendor.trim() : "";
      if (!chosenVendor) {
        return {
          output:
            "finish_mission requires a non-empty 'chosen_vendor' string. Pick the single best provider from the options you researched.",
        };
      }
      const chosenUrl =
        typeof args.chosen_url === "string" && args.chosen_url.trim() ? args.chosen_url.trim() : undefined;
      const reason =
        typeof args.reason === "string" && args.reason.trim()
          ? args.reason.trim()
          : "Selected the strongest available provider for this mission and budget.";
      const vendorsSeen = Array.isArray(args.vendors_seen)
        ? args.vendors_seen
            .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
            .map((item) => item.trim())
        : [];
      const purchaseSummary =
        typeof args.purchase_summary === "string" ? args.purchase_summary.trim() : undefined;

      return {
        output: "Mission decision recorded.",
        finished: {
          decision: rawDecision,
          chosen_vendor: chosenVendor,
          chosen_url: chosenUrl,
          reason,
          vendors_seen: vendorsSeen,
          purchase_summary: purchaseSummary,
        },
      };
    }

    return { output: `Unknown tool '${name}'.` };
  }

  async close(): Promise<void> {
    if (this.browser) {
      try {
        await this.browser.close();
      } finally {
        this.browser = null;
        this.page = null;
        this.latestPopupPage = null;
      }
    }
  }
}
