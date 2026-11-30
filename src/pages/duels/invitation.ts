export interface DuelInvitation { code: string; routes: string[] }

export function readDuelLink(input: string): DuelInvitation | null {
  const url = input.trim();
  if (url.length > 800) return null;
  const match = /^manateca:\/\/join\/([0-9A-HJKMNP-TV-Z]{10})\/?(?:\?via=([0-9A-F:.,%]+))?$/i.exec(url);
  if (!match) return null;
  const routes = match[2] ? (new URLSearchParams("via=" + match[2]).get("via") ?? "").split(",") : [];
  if (routes.length > 6 || routes.some((route) => {
    const [ip, port] = route.split(":");
    return !/^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(route)
      || ip.split(".").some((octet) => Number(octet) > 255) || Number(port) < 1 || Number(port) > 65535;
  })) return null;
  return { code: match[1].toUpperCase(), routes };
}

export function duelLink(code: string, routes: string[] = []) {
  return "manateca://join/" + code + (routes.length ? "?" + new URLSearchParams({ via: routes.join(",") }) : "");
}
