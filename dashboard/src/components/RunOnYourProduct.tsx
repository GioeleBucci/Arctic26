import { type MouseEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AGENTS,
  type Agent,
  type AgentId,
  agentById,
  DEFAULT_AGENT,
  isWebHref,
  runOnYourProductPrompt,
} from "../data/agents.ts";
import { AgentMark } from "./BrandIcons.tsx";

const AGENT_KEY = "calibre.agent";

/**
 * "Run on your product": a split button whose left half opens the remembered coding agent with the setup
 * prompt filled in, and whose right half opens a menu of the others. Picking one runs it and makes it the
 * default, kept in localStorage. Nothing runs until the visitor presses Enter in their agent.
 */
export function RunOnYourProduct() {
  const [choice, setChoice] = useState<AgentId>(DEFAULT_AGENT);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    setChoice(agentById(localStorage.getItem(AGENT_KEY)).id);
  }, []);

  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const prompt = runOnYourProductPrompt();
  const current = agentById(choice);

  const run = useCallback(
    (agent: Agent, event: MouseEvent) => {
      localStorage.setItem(AGENT_KEY, agent.id);
      setChoice(agent.id);
      setOpen(false);
      if (agent.copiesPrompt) {
        void navigator.clipboard?.writeText(prompt).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        });
      }
      if (agent.href(prompt) === null) event.preventDefault();
    },
    [prompt],
  );

  const currentLabel = current.href(prompt) ? `Open in ${current.name}` : current.name;

  return (
    <div ref={root} className={`ryp ${open ? "is-open" : ""}`}>
      <div className="ryp-split">
        <AgentLink
          agent={current}
          prompt={prompt}
          onRun={run}
          className="ryp-main mono"
          title={currentLabel}
          aria-label={`Run on your product: ${currentLabel}`}
        >
          <AgentMark icon={current.icon} size={15} />
          <span>{copied ? "Prompt copied" : "Run on your product"}</span>
        </AgentLink>
        <button
          type="button"
          className="ryp-caret"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={menuId}
          title="Choose an agent"
          onClick={() => setOpen((value) => !value)}
        >
          <svg className="ryp-caret-icon" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M1.5 3.5 5 7l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </button>
      </div>

      {open && (
        <div id={menuId} role="menu" className="ryp-menu">
          <div className="ryp-menu-heading mono">BENCHMARK YOUR OWN PRODUCT</div>
          <p className="ryp-menu-note">
            Your coding agent clones Calibre, asks about your product, sets it up and runs the swarm. It opens
            with the prompt ready. Nothing runs until you press Enter.
          </p>
          {AGENTS.map((agent) => (
            <AgentLink
              key={agent.id}
              agent={agent}
              prompt={prompt}
              onRun={run}
              role="menuitem"
              className="ryp-item"
            >
              <AgentMark icon={agent.icon} size={15} className="ryp-item-mark" />
              <span className="ryp-item-text">
                <span>{agent.name}</span>
                {agent.hint && <span className="ryp-item-hint">{agent.hint}</span>}
              </span>
              {agent.id === choice && (
                <span className="ryp-item-check" aria-hidden="true">
                  ✓
                </span>
              )}
            </AgentLink>
          ))}
        </div>
      )}
    </div>
  );
}

interface AgentLinkProps {
  agent: Agent;
  prompt: string;
  onRun: (agent: Agent, event: MouseEvent) => void;
  className: string;
  role?: string;
  title?: string;
  "aria-label"?: string;
  children: ReactNode;
}

/** One agent as a link the browser follows itself; the clipboard-only entry is a button. */
function AgentLink({ agent, prompt, onRun, className, children, ...rest }: AgentLinkProps) {
  const href = agent.href(prompt);
  if (href === null) {
    return (
      <button type="button" className={className} onClick={(event) => onRun(agent, event)} {...rest}>
        {children}
      </button>
    );
  }
  return (
    <a
      href={href}
      className={className}
      onClick={(event) => onRun(agent, event)}
      {...(isWebHref(href) ? { target: "_blank", rel: "noreferrer" } : {})}
      {...rest}
    >
      {children}
    </a>
  );
}
