import { invoke } from "@tauri-apps/api/core";
import type * as NexusRuntime from "./nexus/runtime";

const nexusCssModules = import.meta.glob("./nexus/runtime.css");
const nexusJsModules = import.meta.glob<typeof NexusRuntime>("./nexus/runtime.js");

export async function loadNexus(): Promise<typeof NexusRuntime> {
  const loadCss = nexusCssModules["./nexus/runtime.css"];
  if (loadCss) {
    await loadCss();
  }
  const loadJs = nexusJsModules["./nexus/runtime.js"];
  if (!loadJs) {
    throw new Error(
      "Optional experimental Nexus runtime bundle (src/pages/duels/xmage/nexus/runtime.js) is not present in this checkout.",
    );
  }
  return loadJs();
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
