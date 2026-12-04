/**
 * The coding agents the "Run on your product" button can hand Calibre to, and the deep link each one
 * accepts. Every link opens the agent with the prompt already in its composer and nothing running:
 * the visitor reads it and presses Enter.
 *
 * The list and the links mirror `viewer/lib/agents.ts` in Dere-Wah/open-slop. Each `href` is the
 * documented scheme, so a change here should cite the page:
 *   Cursor        cursor.com/docs/reference/deeplinks   (10,000-character URL cap)
 *   Codex         developers.openai.com/codex/app/commands#deep-links
 *   Claude Code   code.claude.com/docs/en/deep-links    (5,000-character cap on `q`)
 *   Claude        support.claude.com → "Open Claude Desktop with a link"
 *   Copilot app   docs.github.com → "Using deep links to open the GitHub Copilot app"
 *   VS Code       the Copilot Chat extension's `vscode://GitHub.Copilot-Chat/chat?prompt=`
 *   Warp          docs.warp.dev/terminal/more-features/uri-scheme (no prompt parameter,
 *                 so the prompt goes to the clipboard first)
 */
export type AgentId = "cursor" | "codex" | "claude-code" | "claude" | "copilot" | "vscode" | "warp" | "copy";

export type AgentIcon = "cursor" | "openai" | "claude" | "copilot" | "warp" | "copy";

export interface Agent {
  id: AgentId;
  name: string;
  icon: AgentIcon;
  /** A word under the name in the menu, for the ones that need one. */
  hint?: string;
  /** The link to open, or null for the clipboard-only entry. */
  href: (prompt: string) => string | null;
  /** Put the prompt on the clipboard before following the link. */
  copiesPrompt?: boolean;
}

/** The repository the agent clones. */
export const REPO = { owner: "GioeleBucci", repo: "Arctic26", branch: "main" } as const;
export const REPO_URL = `https://github.com/${REPO.owner}/${REPO.repo}`;
export const SKILL_PATH = ".cursor/skills/run-on-your-product/SKILL.md";

/** The longest deep link any app accepts (Cursor's documented cap). */
export const MAX_URL_LENGTH = 10_000;
/** The longest prompt any app accepts (Claude Code's cap on `q`). */
export const MAX_PROMPT_LENGTH = 5_000;

const enc = encodeURIComponent;

export const AGENTS: readonly Agent[] = [
  {
    id: "cursor",
    name: "Cursor",
    icon: "cursor",
    href: (prompt) => `cursor://anysphere.cursor-deeplink/prompt?text=${enc(prompt)}`,
  },
  {
    id: "codex",
    name: "Codex",
    icon: "openai",
    href: (prompt) => `codex://new?prompt=${enc(prompt)}&originUrl=${enc(REPO_URL)}`,
  },
  {
    id: "claude-code",
    name: "Claude Code",
    icon: "claude",
    hint: "in your terminal",
    href: (prompt) => `claude-cli://open?q=${enc(prompt)}&repo=${enc(`${REPO.owner}/${REPO.repo}`)}`,
  },
  {
    id: "claude",
    name: "Claude",
    icon: "claude",
    hint: "desktop app",
    href: (prompt) => `claude://code/new?q=${enc(prompt)}`,
  },
  {
    id: "copilot",
    name: "GitHub Copilot",
    icon: "copilot",
    hint: "desktop app",
    href: (prompt) => {
      const app =
        `ghapp://session/new?repo=${enc(`${REPO.owner}/${REPO.repo}`)}` +
        `&branch=${enc(REPO.branch)}&mode=interactive&prompt=${enc(prompt)}`;
      return `https://github.com/copilot/app/launch?open=${enc(app)}`;
    },
  },
  {
    id: "vscode",
    name: "VS Code",
    icon: "copilot",
    hint: "Copilot Chat",
    href: (prompt) => `vscode://GitHub.Copilot-Chat/chat?prompt=${enc(prompt)}`,
  },
  {
    id: "warp",
    name: "Warp",
    icon: "warp",
    hint: "copies the prompt first",
    copiesPrompt: true,
    href: () => "warp://action/new_agent_conversation",
  },
  {
    id: "copy",
    name: "Copy as prompt",
    icon: "copy",
    copiesPrompt: true,
    href: () => null,
  },
];

export const DEFAULT_AGENT: AgentId = "cursor";

export function agentById(id: string | null | undefined): Agent {
  return AGENTS.find((agent) => agent.id === id) ?? (AGENTS[0] as Agent);
}

/** True for a link the browser can open in a new tab, as opposed to an app scheme. */
export function isWebHref(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

/**
 * The prompt every agent receives: where Calibre lives, the skill to follow, and the one goal.
 * Under 1,000 characters so it fits every scheme's cap.
 */
export function runOnYourProductPrompt(): string {
  return [
    `Find the right price for my product with Calibre (${REPO_URL}): a swarm of AI buyer agents that ` +
      "shop the web, compare my product with its competitors and pay through a Creem test checkout.",
    `Clone the repository and follow its skill ${SKILL_PATH} (Claude Code also finds it in .claude/skills).`,
    "It asks me about my product, my buyers and my plans, researches competitors with Keenable, writes a " +
      "product profile, deploys what the agents must reach to my Cloudflare account, and runs the dashboard " +
      "locally, with buyer agents on Boat sandboxes and Verda models.",
    "Ask me only for what you cannot find yourself, and never print my API keys.",
  ].join("\n\n");
}
