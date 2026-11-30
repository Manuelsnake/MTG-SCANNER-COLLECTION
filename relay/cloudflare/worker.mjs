import { DurableObject } from "cloudflare:workers";

const minute = 60_000;
const roomLifetime = 12 * 60 * minute;
const inviteLifetime = 20 * minute;
const chunk = 32 * 1024;
const windowBytes = chunk * 4;
const keyPattern = /^[0-9a-f]{32}$/;
const codeAlphabet = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const shortPattern = new RegExp(`^[${codeAlphabet}]{6}$`);
const inviteError = "Codice stanza errato o scaduto.";
const randomCode = () => {
  let code = "";
  const limit = 256 - (256 % codeAlphabet.length);
  while (code.length < 6) {
    for (const byte of crypto.getRandomValues(new Uint8Array(8))) {
      if (byte < limit) code += codeAlphabet[byte % codeAlphabet.length];
      if (code.length === 6) break;
    }
  }
  return code;
};
const newKey = () => crypto.randomUUID().replaceAll("-", "");
const send = (socket, type, fields = {}) => socket.send(JSON.stringify({ type, ...fields }));
const codeDirectory = (env, code) => env.ROOMS.getByName("codes:" + code.slice(0, 2));

function rateAddress(ip) {
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const parts = head ? head.split(":") : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(":") : [];
    parts.push(...Array(Math.max(0, 8 - parts.length - end.length)).fill("0"), ...end);
  }
  // A host can rotate IPv6 addresses within its assigned subnet.
  return parts.slice(0, 4).map(part => part.padStart(4, "0")).join(":");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET" && !url.search) {
      return new Response("ok", { headers: { "Cache-Control": "no-store" } });
    }
    const id = request.headers.get("x-manateca-room") ?? "";
    const short = shortPattern.test(id);
    if (url.pathname !== "/v1/duels" || url.search || request.method !== "GET"
        || request.headers.has("origin") || !(short || keyPattern.test(id))
        || request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Relay request rejected", { status: 403 });
    }
    try {
      const ip = request.headers.get("cf-connecting-ip") ?? "local";
      const fingerprint = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rateAddress(ip))));
      const identity = Array.from(fingerprint, byte => byte.toString(16).padStart(2, "0")).join("");
      const rate = env.ROOMS.getByName("rate:" + identity);
      if (!await rate.admit()) return new Response("Relay rate limit", { status: 429 });
      const headers = new Headers(request.headers);
      headers.delete("x-manateca-short");
      let routingId = id;
      if (short) {
        if (!await env.ROOMS.getByName("short-rate:" + identity).admit(8)) {
          return new Response("Relay rate limit", { status: 429 });
        }
        routingId = await codeDirectory(env, id).lookup(id);
        if (!routingId) return new Response(inviteError, { status: 404 });
        headers.set("x-manateca-room", routingId);
        headers.set("x-manateca-short", id);
      }
      return await env.ROOMS.getByName("room:" + routingId).fetch(new Request(request, { headers }));
    } catch {
      return new Response("Relay temporarily unavailable", { status: 503 });
    }
  },
};

export class DuelsRelay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS room (
      singleton INTEGER PRIMARY KEY, invitation TEXT, guests INTEGER, created INTEGER
    ); CREATE TABLE IF NOT EXISTS grants (
      token TEXT PRIMARY KEY, kind TEXT NOT NULL, expiry INTEGER NOT NULL
    ); CREATE TABLE IF NOT EXISTS rate (
      singleton INTEGER PRIMARY KEY, period INTEGER, count INTEGER
    ); CREATE TABLE IF NOT EXISTS short_invite (
      code TEXT PRIMARY KEY, room TEXT NOT NULL, expires INTEGER NOT NULL, release INTEGER NOT NULL
    );`);
  }

  async reserve(code, room) {
    // Keep a used code reserved for the whole room lifetime so recently shared
    // invitations cannot immediately send a player to an unrelated host.
    const now = Date.now();
    const release = now + roomLifetime;
    const reserved = this.sql.exec(`INSERT INTO short_invite VALUES (?, ?, ?, ?)
      ON CONFLICT(code) DO UPDATE SET room = excluded.room, expires = excluded.expires,
      release = excluded.release WHERE short_invite.release <= ? RETURNING code`,
      code, room, now + inviteLifetime, release, now).toArray().length;
    if (!reserved) return false;
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null || alarm > release) await this.ctx.storage.setAlarm(release);
    return true;
  }

  async lookup(code) {
    return this.sql.exec("SELECT room FROM short_invite WHERE code = ? AND expires > ?", code, Date.now()).toArray()[0]?.room ?? null;
  }

  async admit(limit = 90) {
    const period = Math.floor(Date.now() / minute);
    const previous = this.sql.exec("SELECT period, count FROM rate").toArray()[0];
    if (previous?.period === period && previous.count >= limit) return false;
    const { count } = this.sql.exec(`INSERT INTO rate VALUES (1, ?, 1)
      ON CONFLICT(singleton) DO UPDATE SET
      count = CASE WHEN period = excluded.period THEN count + 1 ELSE 1 END,
      period = excluded.period RETURNING count`, period).one();
    if (count === 1) await this.ctx.storage.setAlarm((period + 1) * minute);
    return count <= limit;
  }

  async fetch(request) {
    if (this.ctx.getWebSockets().length >= 20) return new Response("Relay busy", { status: 503 });
    const deadline = Date.now() + 10_000;
    const scheduled = await this.ctx.storage.getAlarm();
    if (scheduled === null || scheduled > deadline) await this.ctx.storage.setAlarm(deadline);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      role: "pending", room: request.headers.get("x-manateca-room"),
      short: request.headers.get("x-manateca-short"), deadline,
    });
    return new Response(null, { status: 101, webSocket: client });
  }

  sockets(role) {
    return this.ctx.getWebSockets().filter(socket => socket.readyState === WebSocket.OPEN
      && socket.deserializeAttachment().role === role);
  }

  error(socket, message) {
    send(socket, "error", { message });
    this.close(socket, 1008);
  }

  close(socket, code = 1000) {
    const state = socket.deserializeAttachment();
    socket.serializeAttachment({ ...state, role: "closed" });
    if (socket.readyState <= WebSocket.CLOSING) socket.close(code);
  }

  grant(kind, lifetime) {
    const token = newKey();
    this.sql.exec("INSERT INTO grants VALUES (?, ?, ?)", token, kind, Date.now() + lifetime);
    return token;
  }

  hasGrant(token, kind) {
    return typeof token === "string" && keyPattern.test(token) && Boolean(this.sql.exec(
      "SELECT 1 FROM grants WHERE token = ? AND kind = ? AND expiry > ?", token, kind, Date.now(),
    ).toArray().length);
  }

  async webSocketMessage(socket, message) {
    const state = socket.deserializeAttachment();
    try {
      if (state.role === "linked") return this.forward(socket, state, message);
      if (state.role !== "pending" || state.deadline < Date.now() || typeof message !== "string"
          || message.length > 8192) return this.error(socket, "Invalid relay request");
      await this.signal(socket, state, JSON.parse(message));
    } catch {
      this.disconnect(socket, 1011);
    }
  }

  async signal(socket, state, request) {
    const room = this.sql.exec("SELECT * FROM room").toArray()[0];
    const host = this.sockets("host")[0];
    this.sql.exec("DELETE FROM grants WHERE expiry <= ?", Date.now());
    if (request.type === "host" || request.type === "host_short") {
      const short = request.type === "host_short";
      if (host || room || request.code !== state.room || !Number.isInteger(request.seats)
          || state.short || (short && (typeof request.invite_key !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(request.invite_key)))
          || request.seats < 2 || request.seats > 4 || typeof request.invitation !== "string"
          || !/^[A-Za-z0-9_-]{100,6000}$/.test(request.invitation)) {
        return this.error(socket, "Room unavailable or invalid");
      }
      this.sql.exec("INSERT INTO room VALUES (1, ?, ?, ?)", request.invitation, request.seats - 1, Date.now());
      if (short) {
        socket.serializeAttachment({ ...state, role: "registering" });
        try {
          for (let attempt = 0; attempt < 8; attempt++) {
            const code = randomCode();
            if (!await codeDirectory(this.env, code).reserve(code, state.room)) continue;
            if (socket.readyState !== WebSocket.OPEN || socket.deserializeAttachment().role !== "registering") return;
            socket.serializeAttachment({ ...state, role: "host", code, inviteKey: request.invite_key });
            return send(socket, "hosted_short", { code });
          }
        } catch {
          this.disconnect(socket, 1011);
          return;
        }
        this.sql.exec("DELETE FROM room");
        return this.error(socket, "Room unavailable or invalid");
      }
      socket.serializeAttachment({ ...state, role: "host" });
      return send(socket, "hosted", { code: state.room });
    }
    if (!host || !room || room.created + roomLifetime <= Date.now()) {
      return this.error(socket, state.short ? inviteError : "Room unavailable or invitation expired");
    }
    const guests = this.sockets("waiting").length + this.sockets("linked").filter(
      peer => peer.deserializeAttachment().side === "guest",
    ).length;
    if (state.short && request.type !== "resolve_short") return this.error(socket, inviteError);
    const grantCount = kind => this.sql.exec("SELECT count(*) AS count FROM grants WHERE kind = ?", kind).one().count;
    switch (request.type) {
      case "resolve":
        if (host.deserializeAttachment().code || state.room !== request.code || room.created + inviteLifetime <= Date.now()) {
          return this.error(socket, "Room unavailable or invitation expired");
        }
        if (guests >= room.guests || grantCount("resume") >= 24) return this.error(socket, "Room full");
        send(socket, "resolved", { invitation: room.invitation, resume: this.grant("resume", roomLifetime) });
        break;
      case "resolve_short": {
        const { code, inviteKey } = host.deserializeAttachment();
        if (!state.short || state.short !== request.code || code !== state.short
            || room.created + inviteLifetime <= Date.now()) return this.error(socket, inviteError);
        if (guests >= room.guests || grantCount("resume") >= 24) return this.error(socket, "Room full");
        send(socket, "resolved_short", {
          invitation: room.invitation, resume: this.grant("resume", roomLifetime),
          invite_key: inviteKey, room: state.room,
        });
        break;
      }
      case "resume":
        if (!this.hasGrant(request.resume, "resume")) return this.error(socket, "Reconnect credential expired");
        if (guests >= room.guests || grantCount("ticket") >= 12) return this.error(socket, "Room full");
        send(socket, "ticket", { ticket: this.grant("ticket", minute) });
        break;
      case "guest": {
        if (!this.hasGrant(request.ticket, "ticket")) return this.error(socket, "Invalid or expired ticket");
        this.sql.exec("DELETE FROM grants WHERE token = ?", request.ticket);
        if (guests >= room.guests) return this.error(socket, "Room full");
        const pipe = newKey();
        socket.serializeAttachment({ ...state, role: "waiting", pipe, deadline: Date.now() + 10_000 });
        return send(host, "incoming", { pipe });
      }
      case "attach": {
        const guest = this.sockets("waiting").find(peer => {
          const other = peer.deserializeAttachment();
          return other.pipe === request.pipe && other.deadline >= Date.now();
        });
        if (!guest) return this.error(socket, "Invalid or expired host credential");
        const linked = { role: "linked", pipe: request.pipe, outstanding: 0, bytes: 0, messages: 0, acks: 0 };
        socket.serializeAttachment({ ...linked, side: "host" });
        guest.serializeAttachment({ ...linked, side: "guest" });
        send(socket, "paired_flow");
        return send(guest, "paired_flow");
      }
      default:
        return this.error(socket, "Invalid relay request");
    }
    this.close(socket);
  }

  forward(socket, state, message) {
    const peer = this.sockets("linked").find(candidate => {
      const other = candidate.deserializeAttachment();
      return other.pipe === state.pipe && other.side !== state.side;
    });
    if (!peer) return this.disconnect(socket, 1011);
    if (typeof message === "string") {
      const ack = message.length <= 128 && JSON.parse(message);
      const other = peer.deserializeAttachment();
      if (ack?.type !== "ack" || !Number.isSafeInteger(ack.bytes) || ack.bytes <= 0
          || ack.bytes > other.outstanding || other.acks >= other.messages) return this.disconnect(socket, 1008);
      other.acks++;
      other.outstanding -= ack.bytes;
      peer.serializeAttachment(other);
    } else {
      const size = message.byteLength;
      if (size < 1 || size > chunk || state.outstanding + size > windowBytes
          || state.messages >= 150_000 || state.bytes + size > 96 * 1024 * 1024) return this.disconnect(socket, 1008);
      state.outstanding += size;
      state.messages++;
      state.bytes += size;
      socket.serializeAttachment(state);
    }
    peer.send(message);
  }

  disconnect(socket, code) {
    const state = socket.deserializeAttachment();
    this.close(socket, code);
    if (state.role === "host") {
      for (const peer of this.ctx.getWebSockets()) {
        if (peer !== socket) this.disconnect(peer, 1001);
      }
      this.sql.exec("DELETE FROM room; DELETE FROM grants");
    } else if (state.role === "registering") {
      this.sql.exec("DELETE FROM room");
    } else if (state.role === "linked") {
      for (const peer of this.sockets("linked")) {
        const other = peer.deserializeAttachment();
        if (other.pipe !== state.pipe) continue;
        this.logTraffic(other);
        this.close(peer, 1001);
      }
      this.logTraffic(state);
    }
  }

  logTraffic(state) {
    if (state.messages) console.info("duels-traffic", JSON.stringify({
      side: state.side, bytes: state.bytes, frames: state.messages, acknowledgements: state.acks,
    }));
  }

  webSocketClose(socket) { this.disconnect(socket, 1000); }
  webSocketError(socket) { this.disconnect(socket, 1011); }

  async alarm() {
    const now = Date.now();
    this.sql.exec("DELETE FROM short_invite WHERE release <= ?", now);
    const nextRelease = this.sql.exec("SELECT min(release) AS next FROM short_invite").one().next;
    if (nextRelease !== null) await this.ctx.storage.setAlarm(nextRelease);
    this.sql.exec("DELETE FROM rate WHERE period < ?", Math.floor(now / minute));
    const room = this.sql.exec("SELECT created FROM room").toArray()[0];
    const host = this.sockets("host")[0] ?? this.sockets("registering")[0];
    if (host && (!room || room.created + roomLifetime <= now)) this.disconnect(host, 1001);
    if (!host && room) this.sql.exec("DELETE FROM room; DELETE FROM grants");
    for (const socket of this.ctx.getWebSockets()) {
      const { deadline, role } = socket.deserializeAttachment();
      if ((role === "pending" || role === "waiting" || role === "registering") && deadline <= now) this.disconnect(socket, 1008);
    }
    if (this.ctx.getWebSockets().some(socket => socket.readyState === WebSocket.OPEN)) {
      // An idle, hibernated room only needs a wakeup for a pending handshake or its expiry.
      const deadline = Math.min(...this.ctx.getWebSockets().filter(socket => {
        const { role } = socket.deserializeAttachment();
        return role === "pending" || role === "waiting" || role === "registering";
      }).map(socket => socket.deserializeAttachment().deadline), room ? room.created + roomLifetime : now + 30_000);
      await this.ctx.storage.setAlarm(Math.max(now + 100, deadline));
    }
  }
}
