import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [tools = "relay/target/cloudflare-tools/node_modules"] = process.argv.slice(2);
const { WebSocket } = await import(pathToFileURL(resolve(tools, "ws/wrapper.mjs")));
const publicEndpoint = process.env.MANATECA_TEST_PUBLIC_RELAY;
const expiryTest = !publicEndpoint && process.env.MANATECA_TEST_INVITE_EXPIRY === "1";
const workerPath = resolve("relay/cloudflare/worker.mjs");
if (publicEndpoint && publicEndpoint !== "wss://manateca-duels.manateca.workers.dev/v1/duels") {
  throw Error("This smoke test only targets the ManaTeca public relay");
}
const runtime = publicEndpoint ? undefined : new (await import(
  pathToFileURL(resolve(tools, "miniflare/dist/src/index.js"))
)).Miniflare({
  port: Number(process.env.MANATECA_TEST_RELAY_PORT ?? 0),
  modules: true,
  ...(expiryTest ? {
    script: (await readFile(workerPath, "utf8")).replace("const inviteLifetime = 20 * minute;", "const inviteLifetime = 2_000;"),
  } : { scriptPath: workerPath }),
  compatibilityDate: "2026-07-20",
  durableObjects: { ROOMS: { className: "DuelsRelay", useSQLite: true } },
});
const sockets = new Set();
const id = () => randomUUID().replaceAll("-", "");
const sealed = () => randomBytes(512).toString("base64url");
const timeout = () => AbortSignal.timeout(5000);
let endpoint;
const usage = { upgrades: 0, controlsSent: 0, framesSent: 0, bytesSent: 0 };
const headersFor = ip => ip && !publicEndpoint ? { "cf-connecting-ip": ip } : {};

async function open(room, extraHeaders) {
  const socket = new WebSocket(endpoint, { headers: { "x-manateca-room": room, ...extraHeaders }, handshakeTimeout: 5000 });
  sockets.add(socket);
  const queue = [];
  socket.on("message", (data, binary) => {
    queue.push(binary ? data : JSON.parse(data));
    socket.emit("relay-frame");
  });
  socket.once("close", () => sockets.delete(socket));
  await once(socket, "open", { signal: timeout() });
  usage.upgrades++;
  return {
    socket,
    send(value) {
      if (Buffer.isBuffer(value)) {
        usage.framesSent++;
        usage.bytesSent += value.length;
        socket.send(value);
      } else {
        usage.controlsSent++;
        socket.send(JSON.stringify(value));
      }
    },
    async read() {
      if (!queue.length) await once(socket, "relay-frame", { signal: timeout() });
      return queue.shift();
    },
  };
}

async function request(room, signal, ip) {
  const peer = await open(room, headersFor(ip));
  peer.send(signal);
  try { return await peer.read(); }
  finally { peer.socket.close(); }
}

async function hostRoom(ip, seats) {
  const room = id();
  const host = await open(room, headersFor(ip));
  const invitation = sealed();
  host.send({ type: "host", code: room, seats, invitation });
  assert.deepEqual(await host.read(), { type: "hosted", code: room });
  return { host, room, invitation, ip };
}

async function attach(session, resume, ip) {
  const { room, host } = session;
  const { ticket } = await request(room, { type: "resume", resume }, ip);
  const guest = await open(room, headersFor(ip));
  guest.send({ type: "guest", ticket });
  const { pipe } = await host.read();
  const wrongRoom = await request(id(), { type: "attach", pipe }, session.ip);
  assert.equal(wrongRoom.type, "error");
  const link = await open(room, headersFor(session.ip));
  link.send({ type: "attach", pipe });
  for (const peer of [guest, link]) assert.equal((await peer.read()).type, "paired_flow");
  assert.equal((await request(room, { type: "guest", ticket }, ip)).type, "error");
  return { guest, link };
}

try {
  const url = publicEndpoint ? new URL(publicEndpoint.replace(/^wss:/, "https:")) : await runtime.ready;
  assert.equal(await (await fetch(new URL("/health", url))).text(), "ok");
  if (runtime && process.env.MANATECA_TEST_RELAY_PORT) {
    console.log("Cloudflare local relay ready", url.href);
    await once(process, "SIGINT");
    process.exitCode = 0;
  } else {
  endpoint = publicEndpoint ?? `ws://${url.host}/v1/duels`;
  const hostIp = "198.51.100.11";
  const guestIp = "203.0.113.22";
  await assert.rejects(open(id(), { Origin: "https://example.com" }), /403/);
  assert.equal((await request(id(), { type: "resolve", code: id() }, guestIp)).type, "error");
  for (const [hostAddress, guestAddress] of [[hostIp, guestIp], [guestIp, hostIp]]) {
    const session = await hostRoom(hostAddress, 2);
    const resolved = await request(session.room, { type: "resolve", code: session.room }, guestAddress);
    assert.equal(resolved.invitation, session.invitation);
    const { guest, link } = await attach(session, resolved.resume, guestAddress);
    assert.match((await request(session.room, { type: "resolve", code: session.room }, guestAddress)).message, /full/);
    const frames = [32768, 32768, 14, 175].map(size => randomBytes(size));
    for (const data of frames) link.send(data);
    for (const data of frames) {
      assert.deepEqual(await guest.read(), data);
      guest.send({ type: "ack", bytes: data.length });
      assert.deepEqual(await link.read(), { type: "ack", bytes: data.length });
    }
    const reverse = randomBytes(512);
    guest.send(reverse);
    assert.deepEqual(await link.read(), reverse);
    link.send({ type: "ack", bytes: reverse.length });
    assert.equal((await guest.read()).bytes, reverse.length);
    const closed = once(link.socket, "close", { signal: timeout() });
    guest.socket.close();
    await closed;
    const second = await attach(session, resolved.resume, guestAddress);
    const stopped = once(second.guest.socket, "close", { signal: timeout() });
    session.host.socket.close();
    await stopped;
    assert.equal((await request(session.room, { type: "resolve", code: session.room }, guestAddress)).type, "error");
  }
  const expiry = await hostRoom(hostIp, 2);
  const expiredTicket = { type: "guest", ticket: id() };
  assert.match((await request(expiry.room, expiredTicket, guestIp)).message, /expired ticket/);
  if (runtime || process.env.MANATECA_TEST_PUBLIC_SHORT_CODES === "1") {
    const openShortRoom = async ip => {
      const room = id();
      const host = await open(room, headersFor(ip));
      const invitation = sealed();
      const invite_key = randomBytes(32).toString("base64url");
      host.send({ type: "host_short", code: room, seats: 2, invitation, invite_key });
      const issued = await host.read();
      assert.equal(issued.type, "hosted_short");
      assert.match(issued.code, /^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$/);
      return { room, host, invitation, invite_key, code: issued.code, ip };
    };
    const sessions = await Promise.all([openShortRoom(hostIp), openShortRoom(guestIp)]);
    assert.equal(new Set(sessions.map(s => s.code)).size, sessions.length);
    for (const session of sessions) {
      const ip = session.ip === hostIp ? guestIp : hostIp;
      const signal = { type: "resolve_short", code: session.code };
      const resolved = await request(session.code, signal, ip);
      assert.equal(resolved.type, "resolved_short");
      for (const field of ["room", "invitation", "invite_key"]) assert.equal(resolved[field], session[field]);
      assert.equal((await request(session.room, { type: "resolve", code: session.room }, ip)).type, "error");
      await assert.rejects(open(session.code, { ...headersFor(ip), Origin: "https://example.com" }), /403/);
      const { guest, link } = await attach(session, resolved.resume, ip);
      assert.match((await request(session.code, signal, ip)).message, /full/);
      const closed = once(link.socket, "close", { signal: timeout() });
      guest.socket.close();
      await closed;
      if (expiryTest && session === sessions.at(-1)) {
        await new Promise(done => setTimeout(done, 2100));
        await assert.rejects(open(session.code, headersFor(ip)), /404/);
      }
      const second = await attach(session, resolved.resume, ip);
      const disconnected = once(second.guest.socket, "close", { signal: timeout() });
      session.host.socket.close();
      await disconnected;
      if (expiryTest && session === sessions.at(-1)) {
        await assert.rejects(open(session.code, headersFor(ip)), /404/);
        console.log("PASS invite expired while reconnect credential remained valid");
      } else {
        assert.match((await request(session.code, signal, ip)).message, /errato o scaduto/);
      }
    }
    if (runtime) {
      const wrongCode = ["222222", "333333", "444444"].find(code => sessions.every(session => session.code !== code));
      for (let i = 0; i < 8; i++) {
        await assert.rejects(open(wrongCode, headersFor("192.0.2.44")), /404/);
        await assert.rejects(open(wrongCode, headersFor("2001:db8:0:10::" + (i + 1))), /404/);
      }
      await assert.rejects(open(wrongCode, headersFor("192.0.2.44")), /429/);
      await assert.rejects(open(wrongCode, headersFor("2001:0db8:0000:0010:0:0:0:9")), /429/);
    }
    console.log("PASS short invitations: concurrent hosts, separate credentials, room capacity, reconnect and invalidated room"
      + (runtime ? ", including the lookup rate limit" : ""));
  }
  console.log(`PASS ${publicEndpoint ? "public WSS" : "local Cloudflare runtime"}: independent hosts, ordered binary forwarding, capacity, reconnect, invalid tickets, origin and isolation`);
  console.log(JSON.stringify(usage));
  }
} finally {
  for (const socket of sockets) socket.terminate();
  await runtime?.dispose();
}
