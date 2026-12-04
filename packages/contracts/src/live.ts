import { z } from "zod";
import { Id, Timestamp } from "./common.ts";
import { Variant } from "./experiment.ts";
import { CheckoutPath, Outcome } from "./swarm.ts";

/**
 * Where a buyer agent is in its mission. Derived from the agent's own tool calls.
 * starting → searching → reading → comparing → checkout → deciding → done | error
 */
export const AgentPhase = z.enum([
  "starting",
  "searching",
  "reading",
  "comparing",
  "checkout",
  "deciding",
  "done",
  "error",
]);
export type AgentPhase = z.infer<typeof AgentPhase>;

/**
 * Checkout progress, read from the pages the agent sees.
 * requesting (checkout API call) → details (name, address) → payment (card form) → processing → paid
 */
export const CheckoutStage = z.enum(["requesting", "details", "payment", "processing", "paid"]);
export type CheckoutStage = z.infer<typeof CheckoutStage>;

/** Which vendor the agent leans toward right now, and how sure it is. */
export const AgentInclination = z.object({
  /** The vendor as the agent names it. Null before the agent leans anywhere. */
  vendor: z.string().nullable(),
  /** True when `vendor` is the target product. Decided by the swarm, never by the agent. */
  is_target: z.boolean(),
  /** 0 = no preference yet, 1 = decided. */
  conviction: z.number().min(0).max(1),
  /** judge = a separate model read the trace; heuristic = from tool calls only; final = the agent decided. */
  source: z.enum(["judge", "heuristic", "final"]),
});
export type AgentInclination = z.infer<typeof AgentInclination>;

/** The live state of one buyer agent run. Written by the swarm workstream, read by the dashboard. */
export const AgentLiveState = z.object({
  run_id: Id("run"),
  experiment_id: Id("exp"),
  variant_id: Id("var"),
  sandbox_id: z.string().nullable(),
  model: z.string(),
  persona_id: z.string(),
  /** Increases by one on every update of this run. Receivers drop updates with a lower `seq`. */
  seq: z.number().int().nonnegative(),
  updated_at: Timestamp,
  phase: AgentPhase,
  step: z.number().int().nonnegative(),
  max_steps: z.number().int().positive(),
  inclination: AgentInclination,
  /** Vendors the agent is weighing right now, as it names them (at most 8). */
  considering: z.array(z.string()).max(8),
  /** One short line about the agent's latest action, for example "Opened fal.ai/pricing". */
  last_action: z.string().max(160).nullable(),
  checkout_path: CheckoutPath.nullable(),
  /** True when the agent's reasoning credits an agent-ready checkout (API checkout, llms.txt). */
  cites_agent_ready: z.boolean(),
  /** Set when phase is done or error. */
  outcome: Outcome.nullable(),
  chosen_vendor: z.string().nullable(),
  /** LLM tokens (in + out) the buyer agent has used so far in this run. Absent from older agents. */
  tokens_used: z.number().int().nonnegative().optional(),
  /** The agent's latest words, shortened. Card numbers and keys are redacted before it leaves the VM. */
  thought: z.string().max(240).nullable().optional(),
  /** Short factors behind the current leaning, from the judge, for example "lowest price per image". */
  reasons: z.array(z.string().max(60)).max(5).optional(),
  /** How far the agent got through a checkout. Null before it reaches one. */
  checkout_stage: CheckoutStage.nullable().optional(),
});
export type AgentLiveState = z.infer<typeof AgentLiveState>;

/** Sent once per experiment when the swarm launches it. */
export const LiveRoomInit = z.object({
  experiment_id: Id("exp"),
  /** Total runs the experiment plans (VMs × runs per VM). */
  planned_runs: z.number().int().positive(),
  /** Parallel sandboxes (or local workers). */
  vm_count: z.number().int().positive(),
  variants: z.array(Variant).min(1),
  started_at: Timestamp,
});
export type LiveRoomInit = z.infer<typeof LiveRoomInit>;

/** What the swarm sends to a live room. One room per experiment id. */
export const LiveIngestMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("room.init"), init: LiveRoomInit }),
  z.object({ type: z.literal("agent.state"), state: AgentLiveState }),
]);
export type LiveIngestMessage = z.infer<typeof LiveIngestMessage>;

/** What a live room sends to its viewers. A snapshot on connect, then each change. */
export const LiveServerMessage = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("room.snapshot"),
    init: LiveRoomInit.nullable(),
    agents: z.array(AgentLiveState),
  }),
  z.object({ type: z.literal("room.init"), init: LiveRoomInit }),
  z.object({ type: z.literal("agent.state"), state: AgentLiveState }),
]);
export type LiveServerMessage = z.infer<typeof LiveServerMessage>;

/** The live room party name. Clients connect to `/parties/swarm-room/<experiment_id>`. */
export const LIVE_PARTY = "swarm-room";

/**
 * Signs a live-room write. The subject is a run id for agent.state, or "init" for room.init.
 * The realtime server checks it with the same key, so agents never hold the key itself.
 */
export async function signLiveToken(key: string, room: string, subject: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(`${room}:${subject}`));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
