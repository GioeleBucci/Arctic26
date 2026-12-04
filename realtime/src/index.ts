import { AgentLiveState, LiveIngestMessage, LiveRoomInit } from "@arctic/contracts";
import { type Connection, routePartykitRequest, Server } from "partyserver";
import {
  applyIngest,
  emptyRoom,
  historyMessage,
  ROOM_ID_RE,
  type RoomState,
  snapshotMessage,
  verifyIngestToken,
} from "./room.ts";

export interface Env {
  SwarmRoom: DurableObjectNamespace<SwarmRoom>;
  /** Signs agent writes. The swarm hands each run a token derived from it, never the key. */
  REALTIME_INGEST_KEY?: string;
}

const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

/**
 * One live room per experiment. Agents POST signed updates; dashboards connect over WebSocket
 * and get a snapshot, then every change. State survives hibernation in Durable Object storage.
 */
export class SwarmRoom extends Server<Env> {
  static override options = { hibernate: true };

  private room: RoomState = emptyRoom();

  override async onStart(): Promise<void> {
    const room = emptyRoom();
    const storedInit = await this.ctx.storage.get("init");
    const parsedInit = LiveRoomInit.safeParse(storedInit);
    if (parsedInit.success) room.init = parsedInit.data;
    const storedAgents = await this.ctx.storage.list({ prefix: "agent:" });
    for (const value of storedAgents.values()) {
      const parsed = AgentLiveState.safeParse(value);
      if (parsed.success) room.agents.set(parsed.data.run_id, parsed.data);
    }
    const storedEvents = await this.ctx.storage.list({ prefix: "event:" });
    for (const value of storedEvents.values()) {
      if (!value || typeof value !== "object") continue;
      const rec = value as { t_ms?: unknown; state?: unknown };
      const parsedState = AgentLiveState.safeParse(rec.state);
      if (typeof rec.t_ms === "number" && Number.isFinite(rec.t_ms) && parsedState.success) {
        room.history.push({ t_ms: rec.t_ms, state: parsedState.data });
      }
    }
    this.room = room;
  }

  override onConnect(connection: Connection): void {
    connection.send(JSON.stringify(snapshotMessage(this.room)));
  }

  override onMessage(): void {
    // Viewers are read-only.
  }

  override async onRequest(request: Request): Promise<Response> {
    if (!ROOM_ID_RE.test(this.name)) {
      return json({ error: "Room id must be an experiment id (exp_...)." }, 400);
    }
    if (request.method === "GET") {
      const reqUrl = new URL(request.url);
      if (reqUrl.searchParams.get("history") === "1") {
        return json(historyMessage(this.room));
      }
      return json(snapshotMessage(this.room));
    }
    if (request.method !== "POST") {
      return json({ error: "Use GET for a snapshot or POST to publish." }, 405);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON body." }, 400);
    }
    const parsed = LiveIngestMessage.safeParse(body);
    if (!parsed.success) {
      return json(
        { error: "Body is not a LiveIngestMessage.", issues: parsed.error.issues.slice(0, 5) },
        400,
      );
    }

    const auth = request.headers.get("authorization");
    const bearer = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : null;
    if (!(await verifyIngestToken(this.env.REALTIME_INGEST_KEY ?? "", this.name, parsed.data, bearer))) {
      return json({ error: "Invalid live token." }, 401);
    }

    const result = applyIngest(this.room, this.name, parsed.data);
    if (!result.applied) {
      return json({ ok: true, applied: false, reason: result.reason }, result.reason === "stale" ? 200 : 409);
    }
    if (parsed.data.type === "room.init") {
      await this.ctx.storage.put("init", parsed.data.init);
    } else {
      const writes: Record<string, unknown> = {
        [`agent:${parsed.data.state.run_id}`]: parsed.data.state,
      };
      if (result.historyEvent !== undefined && result.historyIndex !== undefined) {
        const key = `event:${String(result.historyIndex).padStart(6, "0")}`;
        writes[key] = result.historyEvent;
      }
      await this.ctx.storage.put(writes);
    }
    this.broadcast(JSON.stringify(result.broadcast));
    return json({ ok: true, applied: true });
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/api/health")) {
      return json({
        ok: true,
        service: "arctic26-realtime",
        ingest_key_set: Boolean(env.REALTIME_INGEST_KEY),
      });
    }
    return (
      (await routePartykitRequest(request, env as unknown as Record<string, unknown>, { cors: true })) ??
      json({ error: "Not found. Rooms live at /parties/swarm-room/<experiment_id>." }, 404)
    );
  },
} satisfies ExportedHandler<Env>;
