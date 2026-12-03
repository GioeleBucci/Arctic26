import { AgentRun, Experiment, Variant } from "@arctic/contracts";

export function validateExperiment(raw: unknown): Experiment {
  return Experiment.parse(raw);
}

export function validateVariant(raw: unknown): Variant {
  return Variant.parse(raw);
}

export function validateAgentRun(raw: unknown): AgentRun {
  return AgentRun.parse(raw);
}
