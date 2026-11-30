import { invoke } from "@tauri-apps/api/core";

export async function loadNexus() {
  await import("./nexus/runtime.css");
  return import("./nexus/runtime.js");
}

export type ServiceStatus = {
  phase: "preparing" | "extracting" | "parallel_catalog" | "server_catalog" | "proxy_catalog" | "ready" | "stopping" | "stopped" | "failed";
  token?: string;
  error?: string;
  ports: { socket: number; server: number };
};

export function getService(sessionId: string) {
  return invoke<ServiceStatus>("xmage_status", { sessionId });
}

export async function stopService(sessionId: string) {
  await invoke("xmage_stop", { sessionId });
  for (let index = 0; index < 20; index++) {
    const { phase } = await getService(sessionId);
    if (phase === "stopped" || phase === "failed") return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}
