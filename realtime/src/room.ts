import {
  type AgentLiveState,
  type LiveIngestMessage,
  type LiveRoomInit,
  type LiveServerMessage,
  signLiveToken,
} from "@arctic/contracts";

export const ROOM_ID_RE = /^exp_[A-Za-z0-9]+$/;
export const MAX_HISTORY_EVENTS = 2000;

export interface RoomHistoryEvent {
  /** Epoch milliseconds when this state was accepted by the room. */
  t_ms: number;
  state: AgentLiveState;
}

export interface RoomState {
  init: LiveRoomInit | null;
  agents: Map<string, AgentLiveState>;
  history: RoomHistoryEvent[];
}

export function emptyRoom(): RoomState {
  return { init: null, agents: new Map(), history: [] };
}

export function snapshotMessage(room: RoomState): LiveServerMessage {
  return { type: "room.snapshot", init: room.init, agents: [...room.agents.values()] };
}

export function historyMessage(room: RoomState): {
  type: "room.history";
  init: LiveRoomInit | null;
  agents: AgentLiveState[];
  events: RoomHistoryEvent[];
} {
  return {
    type: "room.history",
    init: room.init,
    agents: [...room.agents.values()],
    events: room.history,
  };
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** The token subject for a write: the run id for agent.state, "init" for room.init. */
export function ingestSubject(message: LiveIngestMessage): string {
  return message.type === "agent.state" ? message.state.run_id : "init";
}

export async function verifyIngestToken(
  key: string,
  roomId: string,
  message: LiveIngestMessage,
  bearer: string | null,
): Promise<boolean> {
  if (!key || !bearer) return false;
  const expected = await signLiveToken(key, roomId, ingestSubject(message));
  return timingSafeEqual(expected, bearer);
}

export type ApplyResult =
  | { applied: true; broadcast: LiveServerMessage; historyEvent?: RoomHistoryEvent; historyIndex?: number }
  | { applied: false; reason: "wrong_room" | "stale" };

/** Applies one ingest message. Drops writes for another room and agent states older than the stored one. */
export function applyIngest(
  room: RoomState,
  roomId: string,
  message: LiveIngestMessage,
  nowMs: number = Date.now(),
): ApplyResult {
  if (message.type === "room.init") {
    if (message.init.experiment_id !== roomId) return { applied: false, reason: "wrong_room" };
    room.init = message.init;
    return { applied: true, broadcast: { type: "room.init", init: message.init } };
  }
  const { state } = message;
  if (state.experiment_id !== roomId) return { applied: false, reason: "wrong_room" };
  const previous = room.agents.get(state.run_id);
  if (previous && previous.seq >= state.seq) return { applied: false, reason: "stale" };
  room.agents.set(state.run_id, state);
  const historyEvent: RoomHistoryEvent = { t_ms: nowMs, state };
  let historyIndex: number | undefined;
  if (room.history.length < MAX_HISTORY_EVENTS) {
    historyIndex = room.history.length;
    room.history.push(historyEvent);
  }
  return { applied: true, broadcast: { type: "agent.state", state }, historyEvent, historyIndex };
}
