import { type AgentLiveState, LIVE_PARTY, type LiveRoomInit, LiveServerMessage } from "@arctic/contracts";
import { useEffect, useRef, useState } from "react";

/** Live room server. Local dev sets VITE_REALTIME_URL=http://127.0.0.1:1999 (see `mise run local`). */
export const REALTIME_URL: string =
  (import.meta.env.VITE_REALTIME_URL as string | undefined)?.replace(/\/+$/, "") ||
  "https://arctic26-realtime.derewah.workers.dev";

export type LiveRoomStatus = "idle" | "connecting" | "live" | "offline";

export interface LiveRoomState {
  status: LiveRoomStatus;
  init: LiveRoomInit | null;
  agents: AgentLiveState[];
}

const IDLE: LiveRoomState = { status: "idle", init: null, agents: [] };

export function liveRoomSocketUrl(experimentId: string, base = REALTIME_URL): string {
  return `${base.replace(/^http/, "ws")}/parties/${LIVE_PARTY}/${encodeURIComponent(experimentId)}`;
}

/** Folds one server message into the room. Ignores agent states older than the stored one. */
export function reduceLiveRoom(
  state: { init: LiveRoomInit | null; agents: Map<string, AgentLiveState> },
  message: LiveServerMessage,
): void {
  if (message.type === "room.snapshot") {
    state.init = message.init;
    state.agents = new Map(message.agents.map((a) => [a.run_id, a]));
    return;
  }
  if (message.type === "room.init") {
    state.init = message.init;
    return;
  }
  const prev = state.agents.get(message.state.run_id);
  if (!prev || prev.seq < message.state.seq) {
    state.agents.set(message.state.run_id, message.state);
  }
}

/**
 * Subscribes to the live room of one experiment. Reconnects with backoff.
 * Pass null to disconnect (no active run).
 */
export function useLiveRoom(experimentId: string | null): LiveRoomState {
  const [state, setState] = useState<LiveRoomState>(IDLE);
  const roomRef = useRef<{ init: LiveRoomInit | null; agents: Map<string, AgentLiveState> }>({
    init: null,
    agents: new Map(),
  });

  useEffect(() => {
    if (!experimentId) {
      roomRef.current = { init: null, agents: new Map() };
      setState(IDLE);
      return;
    }
    roomRef.current = { init: null, agents: new Map() };
    let socket: WebSocket | null = null;
    let closed = false;
    let attempt = 0;
    let retryTimer = 0;
    let flushTimer = 0;

    // Batches bursts of updates into one render. A timer, not requestAnimationFrame: rAF pauses in
    // background tabs and would freeze the room until the tab is visible again.
    const publish = (status: LiveRoomStatus) => {
      if (flushTimer) return;
      flushTimer = window.setTimeout(() => {
        flushTimer = 0;
        setState({ status, init: roomRef.current.init, agents: [...roomRef.current.agents.values()] });
      }, 50);
    };

    const connect = () => {
      if (closed) return;
      setState((prev) => ({ ...prev, status: prev.status === "live" ? "live" : "connecting" }));
      socket = new WebSocket(liveRoomSocketUrl(experimentId));
      socket.addEventListener("open", () => {
        attempt = 0;
      });
      socket.addEventListener("message", (event) => {
        let raw: unknown;
        try {
          raw = JSON.parse(String(event.data));
        } catch {
          return;
        }
        const parsed = LiveServerMessage.safeParse(raw);
        if (!parsed.success) return;
        reduceLiveRoom(roomRef.current, parsed.data);
        publish("live");
      });
      socket.addEventListener("close", () => {
        if (closed) return;
        attempt += 1;
        setState((prev) => ({ ...prev, status: attempt > 3 ? "offline" : "connecting" }));
        retryTimer = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** Math.min(attempt, 5)));
      });
      socket.addEventListener("error", () => {
        socket?.close();
      });
    };

    connect();
    return () => {
      closed = true;
      window.clearTimeout(retryTimer);
      window.clearTimeout(flushTimer);
      socket?.close();
    };
  }, [experimentId]);

  return state;
}
