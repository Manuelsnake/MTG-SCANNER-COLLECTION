export interface ScryfallRateLimitStatusDto {
  blocked: boolean;
  retry_after_secs: number;
  consecutive_429: number;
  message?: string | null;
}

export function isScryfallRateLimitError(error: unknown): boolean {
  const msg = String(error ?? "").toLowerCase();
  return (
    msg.includes("rate limit") ||
    msg.includes("limite richieste scryfall") ||
    msg.includes("http 429") ||
    msg.includes("429")
  );
}

export function extractRateLimitSeconds(error: unknown, fallback = 60): number {
  const text = String(error ?? "");
  const match = text.match(/(\d+)\s*(?:s|sec|secs|second|seconds|secondi)\b/i);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(parsed, 1);
    }
  }
  return fallback;
}

export function formatRateLimitNotice(error: unknown, italian = true): string {
  const secs = extractRateLimitSeconds(error, 60);
  if (italian) {
    return `Limite richieste Scryfall raggiunto (HTTP 429). Pausa automatica: riprova tra ${secs}s. I dati locali restano disponibili.`;
  }
  return `Scryfall rate limit reached (HTTP 429). Cooling down for ${secs}s. Local cache remains available.`;
}
