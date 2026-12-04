import { type MouseEvent, type ReactNode, useCallback, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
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
 * "Calibrate your product": a button that opens a popup of coding agents. Picking one opens it with the
 * setup prompt filled in and makes it the default, kept in localStorage. Nothing runs until the visitor
 * presses Enter in their agent.
 */
export function RunOnYourProduct() {
  const [choice, setChoice] = useState<AgentId>(DEFAULT_AGENT);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const titleId = useId();

  useEffect(() => {
    setChoice(agentById(localStorage.getItem(AGENT_KEY)).id);
  }, []);

  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);

  const prompt = runOnYourProductPrompt();

  const copyPrompt = useCallback(() => {
    void navigator.clipboard?.writeText(prompt).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  }, [prompt]);

  const run = useCallback(
    (agent: Agent, event: MouseEvent) => {
      localStorage.setItem(AGENT_KEY, agent.id);
      setChoice(agent.id);
      if (agent.copiesPrompt) copyPrompt();
      if (agent.href(prompt) === null) event.preventDefault();
      else setOpen(false);
    },
    [prompt, copyPrompt],
  );

  return (
    <div className="ryp">
      <button
        type="button"
        className="ryp-open mono"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <img src="/calibre-icon.gif" alt="" width={15} height={15} className="ryp-open-mark" />
        <span>Calibrate your product</span>
        <span aria-hidden="true">→</span>
      </button>

      {open &&
        createPortal(
          <div className="ryp-backdrop" onPointerDown={(e) => e.target === e.currentTarget && setOpen(false)}>
            <div className="ryp-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
              <button type="button" className="ryp-close" aria-label="Close" onClick={() => setOpen(false)}>
                ×
              </button>
              <div className="ryp-kicker mono">CALIBRE · RUN IT ON YOUR OWN</div>
              <h2 id={titleId} className="ryp-title">
                Calibrate your product
              </h2>
              <p className="ryp-note">
                Your coding agent clones Calibre, asks about your product, sets it up and runs the swarm. It
                opens with the prompt ready. Nothing runs until you press Enter.
              </p>

              <div className="ryp-grid">
                {AGENTS.map((agent) => (
                  <AgentLink
                    key={agent.id}
                    agent={agent}
                    prompt={prompt}
                    onRun={run}
                    className={`ryp-tile ${agent.id === choice ? "is-last" : ""}`}
                  >
                    <AgentMark icon={agent.icon} size={22} className="ryp-tile-mark" />
                    <span className="ryp-tile-text">
                      <span className="ryp-tile-name">{agent.name}</span>
                      <span className="ryp-tile-hint">
                        {agent.copiesPrompt ? "copies the prompt" : (agent.hint ?? "opens with the prompt")}
                      </span>
                    </span>
                    {agent.id === choice ? <span className="ryp-tile-tag mono">LAST USED</span> : null}
                  </AgentLink>
                ))}
              </div>

              <div className="ryp-prompt">
                <div className="ryp-prompt-head mono">
                  <span>THE PROMPT</span>
                  <button type="button" className="ryp-copy mono" onClick={copyPrompt}>
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
                <pre className="ryp-prompt-body">{prompt}</pre>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

interface AgentLinkProps {
  agent: Agent;
  prompt: string;
  onRun: (agent: Agent, event: MouseEvent) => void;
  className: string;
  children: ReactNode;
}

/** One agent as a link the browser follows itself; the clipboard-only entry is a button. */
function AgentLink({ agent, prompt, onRun, className, children }: AgentLinkProps) {
  const href = agent.href(prompt);
  if (href === null) {
    return (
      <button type="button" className={className} onClick={(event) => onRun(agent, event)}>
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
    >
      {children}
    </a>
  );
}
