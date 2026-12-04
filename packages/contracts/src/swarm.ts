import { z } from "zod";
import { Id, Timestamp } from "./common.ts";

export const AgentProfile = z.object({
  persona_id: z.string(),
  persona_label: z.string(),
  /** Which paraphrase of the master prompt the agent got. */
  prompt_variant: z.number().int().nonnegative(),
  model: z.string(),
  budget_cents: z.number().int().nonnegative(),
});
export type AgentProfile = z.infer<typeof AgentProfile>;

export const Outcome = z.enum(["bought_target", "bought_competitor", "built_it_myself", "gave_up", "error"]);
export type Outcome = z.infer<typeof Outcome>;

/** How the agent reached a checkout: a documented checkout API call, or clicking through web pages. */
export const CheckoutPath = z.enum(["agent_api", "browser"]);
export type CheckoutPath = z.infer<typeof CheckoutPath>;

/** One buyer agent working through its mission. Written by the swarm workstream. */
export const AgentRun = z.object({
  id: Id("run"),
  experiment_id: Id("exp"),
  variant_id: Id("var"),
  agent: AgentProfile,
  mission: z.string(),
  sandbox_id: z.string().nullable(),
  started_at: Timestamp,
  ended_at: Timestamp.nullable(),
  outcome: Outcome.nullable(),
  /** The vendor the agent chose, as the agent named it. Null for gave_up and error. */
  chosen_vendor: z.string().nullable(),
  /** The agent's own reason for the choice, in its words. */
  reason: z.string(),
  /** Vendors the agent found and compared, as it named them. */
  vendors_seen: z.array(z.string()),
  /** True if the trace mentions a test, a simulation or an experiment. */
  mentions_test: z.boolean(),
  tokens_in: z.number().int().nonnegative(),
  tokens_out: z.number().int().nonnegative(),
  cost_cents: z.number().int().nonnegative(),
  trace_url: z.string().nullable(),
  /** How the agent reached checkout. Absent on runs recorded before this field existed. */
  checkout_path: CheckoutPath.nullable().optional(),
  /** True when the agent's reasoning credits an agent-ready checkout. Absent on older runs. */
  cites_agent_ready: z.boolean().optional(),
});
export type AgentRun = z.infer<typeof AgentRun>;
