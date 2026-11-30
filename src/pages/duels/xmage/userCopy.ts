export function duelErrorText(message: string | null | undefined, italian: boolean): string {
  let text = message ?? "";
  if (italian) {
    text = text
      .replace("Room unavailable or invitation expired", "Stanza non disponibile o invito scaduto")
      .replace("Room unavailable or invalid", "Stanza non disponibile")
      .replace("Room full", "Stanza al completo")
      .replace("Reconnect credential expired", "Riconnessione scaduta. Chiedi un nuovo invito")
      .replace("Relay rate limit. Try again in a minute", "Troppi tentativi. Riprova tra un minuto")
      .replace(/Relay (?:temporarily unavailable|connection timed out|connection or TLS verification failed)/,
        "Servizio online non raggiungibile. Controlla la connessione e riprova");
  } else {
    text = text
      .replace("Codice stanza errato o scaduto.", "Invalid or expired room code.")
      .replace("Troppi tentativi. Riprova tra un minuto.", "Too many attempts. Try again in a minute.");
  }
  return text.replace(/\b(?:XMage(?:\s+Nexus)?|Mage\.Proxy)\b/gi, italian ? "Duelli" : "Duels");
}
