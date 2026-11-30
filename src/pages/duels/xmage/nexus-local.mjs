import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect, createServer as createTcpServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const host = "127.0.0.1";
const ports = { server: 27171, callback: 27172, ws: 28787, web: 28788, control: 28789 };
const controlOrigin = `http://${host}:${ports.control}`;
const webOrigin = `http://${host}:${ports.web}`;
const clientUrl = `${webOrigin}/?proxy=${host}:${ports.ws}&server=${host}:${ports.server}`;
const revision = "c1c445e";

if (process.argv.length !== 3) {
  console.error("Usage: node nexus-local.mjs <verified external Nexus v0.7.1 lab>");
  process.exit(2);
}

const lab = resolve(process.argv[2]);
const serverDirectory = join(lab, "server");
const proxyDirectory = join(lab, "proxy");
const work = join(lab, "phase3a-runtime");
const web = join(lab, "nexus-client-src", "web", "dist");
const java = join(lab, "jre", "bin", "java.exe");
const proxyJar = join(proxyDirectory, "mage-proxy-1.4.63.jar");
const version = JSON.parse(readFileSync(join(serverDirectory, "version.json"), "utf8"));
const config = readFileSync(join(serverDirectory, "config", "config.xml"), "utf8");
const serverConfig = config.match(/<server\s[^>]*>/)?.[0] ?? "";
const configValues = { serverAddress: host, port: ports.server, secondaryBindPort: ports.callback, authenticationActivated: false, saveGameActivated: false };
if (version.gitSha !== revision || version.xmage !== "1.4.63-V1"
  || version.proxyJar !== "mage-proxy-1.4.63.jar" || !existsSync(java) || !existsSync(proxyJar)
  || !existsSync(join(web, "index.html"))
  || Object.entries(configValues).some(([key, value]) => !serverConfig.includes(`${key}="${value}"`))) {
  throw new Error("Use the verified Phase 2 components, local server configuration and pinned Nexus client build.");
}
mkdirSync(join(work, "profile"), { recursive: true });
mkdirSync(join(work, "tmp"), { recursive: true });

const token = randomBytes(24).toString("hex");
const children = [];
let state = "stopped";
let error = "";
let operation = null;
let shutdown = null;
let abort = null;
let probeResult = { at: 0, sessions: null };

function launch(name, cwd, args) {
  const log = openSync(join(work, name + ".log"), "a");
  try {
    const child = spawn(java, args, { cwd, windowsHide: true, stdio: ["ignore", log, log] });
    const record = { name, child, exited: false, done: null };
    record.done = new Promise((done) => {
      const finished = (reason) => {
        record.exited = true;
        done();
        if (state === "starting" || state === "loading" || state === "ready") {
          error = `${name}: ${reason}`;
          abort?.abort();
          if (!operation) void stop("error");
        }
      };
      child.once("exit", (code, signal) => finished(signal ?? `exit ${code}`));
      child.once("error", (failure) => finished(failure.message));
    });
    children.push(record);
  } finally {
    closeSync(log);
  }
}

async function stopChildren() {
  const remaining = [];
  for (const record of children.splice(0).reverse()) {
    if (!record.exited) {
      record.child.kill();
      await Promise.race([record.done, delay(4000, undefined, { ref: false })]);
    }
    if (!record.exited) remaining.push(record);
  }
  children.push(...remaining.reverse());
  if (remaining.length) throw new Error("Still running: " + remaining.map(({ name }) => name).join(", "));
}

async function checkFree(port) {
  await new Promise((done, reject) => {
    const socket = createTcpServer();
    socket.once("error", reject);
    socket.listen(port, host, () => socket.close(done));
  });
}

async function isListening(port) {
  return new Promise((done) => {
    const socket = connect(port, host);
    socket.setTimeout(400);
    for (const [event, ok] of [["connect", true], ["error", false], ["timeout", false]]) {
      socket.once(event, () => { socket.destroy(); done(ok); });
    }
  });
}

async function waitUntil(check, timeout, signal, message) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    signal.throwIfAborted();
    if (await check()) return;
    await delay(500, undefined, { signal });
  }
  throw new Error(message);
}

async function proxyHealth() {
  try {
    const response = await fetch(webOrigin + "/ready", { signal: AbortSignal.timeout(1500) });
    const body = await response.json();
    return response.ok && body.ready === true ? body : null;
  } catch {
    return null;
  }
}

async function start() {
  if (operation || children.length || state === "ready") return;
  abort = new AbortController();
  const { signal } = abort;
  error = "";
  state = "starting";
  operation = (async () => {
    try {
      for (const port of [ports.server, ports.callback, ports.ws, ports.web]) await checkFree(port);
      signal.throwIfAborted();
      const javaOptions = ["-Dfile.encoding=UTF-8", `-Dh2.bindAddress=${host}`,
        `-Djava.rmi.server.hostname=${host}`, `-Duser.home=${join(work, "profile")}`,
        `-Djava.io.tmpdir=${join(work, "tmp")}`, "-Xms128m", "-Xmx1024m"];
      launch("server", serverDirectory, [...javaOptions, ...version.server.addOpens, "-Dxmage.testMode=false",
        "-cp", version.server.classpath.join(";"), version.server.mainClass]);
      await waitUntil(() => isListening(ports.server), 240000, signal, "XMage server startup timeout");
      state = "loading";
      launch("proxy", proxyDirectory, [...javaOptions, ...version.proxy.addOpens, "-cp", proxyJar, version.proxy.mainClass,
        "--bind", host, "--host", host, "--port", String(ports.server), "--wsPort", String(ports.ws),
        "--httpPort", String(ports.web), "--webDir", web, "--restoreIds", "none", "--sim", "off"]);
      await waitUntil(proxyHealth, 180000, signal, "Nexus card catalogue timeout");
      signal.throwIfAborted();
      probeResult = { at: 0, sessions: null };
      state = "ready";
    } catch (failure) {
      if (!error && !signal.aborted) error = String(failure);
      try { await stopChildren(); } catch (cleanup) { error += ` ${cleanup.message}`; }
      if (state !== "stopping") state = "error";
    } finally {
      operation = null;
    }
  })();
}

function stop(finalState = "stopped") {
  if (shutdown) return shutdown;
  state = "stopping";
  abort?.abort();
  shutdown = (async () => {
    await operation;
    try {
      await stopChildren();
      state = finalState;
    } catch (failure) {
      state = "error";
      error = failure.message;
    } finally {
      shutdown = null;
    }
  })();
  return shutdown;
}

const page = (nonce) => `<!doctype html>
<html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>ManaTeca · XMage Nexus</title>
<style nonce="${nonce}">body{color:#e7efff;background:#10172a;font:1rem system-ui;max-width:38rem;margin:12vh auto;padding:0 1.2rem}button,a{margin:.4rem .55rem .4rem 0;padding:.55rem .75rem}a{color:#99e8f2}button{font:inherit}p{line-height:1.5}</style>
<main><h1>XMage Nexus · Sperimentale</h1>
<p role="status" id="status">Connessione al launcher…</p>
<button id="start">Avvia server locale</button><button id="stop">Arresta server locale</button>
<a id="client" href="${clientUrl}" target="_blank" rel="noopener" hidden>Apri il client Nexus</a>
<p>Chiudi le partite e disconnetti i giocatori prima di arrestare. L’uscita dal browser può lasciare i bot in gioco.</p></main>
<script nonce="${nonce}">
const messages={stopped:"Server locale spento",starting:"Avvio XMage…",loading:"Caricamento catalogo e proxy…",ready:"Nexus pronto",stopping:"Arresto in corso…",error:"Errore del server locale"};
const status=document.getElementById("status"), start=document.getElementById("start"), stop=document.getElementById("stop"), client=document.getElementById("client");
async function update(){
  try {
    const response=await fetch("/status");
    if(!response.ok) throw Error("Stato non disponibile");
    const result=await response.json();
    status.textContent=messages[result.state]+(result.sessions===null?"":(" · Sessioni proxy: "+result.sessions))+(result.error?" · "+result.error:"");
    start.disabled=!result.canStart;
    stop.disabled=!result.canStop;
    client.hidden=result.state!=="ready";
  } catch { status.textContent="Launcher locale disconnesso"; start.disabled=true; stop.disabled=true; client.hidden=true; }
}
async function command(action){
  start.disabled=true;stop.disabled=true;
  try { await fetch("/"+action,{method:"POST",headers:{"X-Nexus-Control":"${token}"}}); } finally { await update(); }
}
start.onclick=()=>command("start");stop.onclick=()=>command("stop");update();setInterval(update,1500);
</script></html>`;

const server = createServer(async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.headers.host !== `${host}:${ports.control}`) return response.writeHead(403).end();
  if (request.method === "GET" && request.url === "/") {
    const nonce = randomBytes(16).toString("base64");
    response.setHeader("Content-Security-Policy", `default-src 'none'; connect-src 'self'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`);
    return response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(nonce));
  }
  if (request.method === "GET" && request.url === "/status") {
    if (state === "ready" && Date.now() - probeResult.at > 1500) {
      const health = await proxyHealth();
      probeResult = { at: Date.now(), sessions: health?.sessions ?? null };
    }
    const current = { state, error, sessions: state === "ready" ? probeResult.sessions : null,
      canStart: !operation && !children.length && state !== "stopping",
      canStop: !!children.length || !!operation };
    return response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(current));
  }
  if (request.method === "POST" && ["/start", "/stop"].includes(request.url)) {
    if (request.headers.origin !== controlOrigin || request.headers["x-nexus-control"] !== token) return response.writeHead(403).end();
    if (request.url === "/start") void start();
    else if (state !== "stopping") void stop();
    return response.writeHead(202).end();
  }
  response.writeHead(404).end();
});
server.listen(ports.control, host, () => console.log(controlOrigin));
async function exit() {
  await stop();
  server.close();
  if (children.length) process.exitCode = 1;
}
process.once("SIGINT", exit);
process.once("SIGTERM", exit);

