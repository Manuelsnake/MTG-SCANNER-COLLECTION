import { invoke } from "@tauri-apps/api/core";
import { KeyRound } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useI18n } from "../i18n";

export interface CardTraderCredentialStatus {
  configured: boolean;
  persistent: boolean;
}

const button = "rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm font-semibold hover:bg-slate-700 disabled:opacity-50";

export function CardTraderSettings() {
  const { language } = useI18n();
  const tr = (it: string, en: string) => language === "it" ? it : en;
  const [status, setStatus] = useState<CardTraderCredentialStatus>();
  const [token, setToken] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void invoke<CardTraderCredentialStatus>("cardtrader_credential_status")
      .then((value) => { if (active) setStatus(value); })
      .catch((failure) => { if (active) setError(String(failure)); });
    return () => { active = false; };
  }, []);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !token.trim()) return;
    setBusy(true);
    setError("");
    setMessage("");
    const value = token.trim();
    setToken("");
    try {
      await invoke("cardtrader_save_credential", { token: value });
      setStatus(await invoke<CardTraderCredentialStatus>("cardtrader_credential_status"));
      setEditing(false);
      setMessage(tr("CardTrader collegato.", "CardTrader connected."));
    } catch (failure) { setError(String(failure)); }
    finally { setBusy(false); }
  };

  const disconnect = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await invoke("cardtrader_disconnect");
      setStatus(await invoke<CardTraderCredentialStatus>("cardtrader_credential_status"));
      setEditing(false);
      setToken("");
      setMessage(tr("CardTrader scollegato da ManaTeca.", "CardTrader disconnected from ManaTeca."));
    } catch (failure) { setError(String(failure)); }
    finally { setBusy(false); }
  };

  return <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-5" aria-labelledby="cardtrader-settings">
    <div className="flex items-center gap-3">
      <KeyRound className="h-5 w-5 text-cyan-300" />
      <div>
        <h2 id="cardtrader-settings" className="font-semibold">CardTrader</h2>
        <p className="text-sm text-slate-400">
          {status?.persistent === false
            ? tr("Il token dura per la sessione corrente.", "The token is kept for the current session.")
            : tr("Il token viene protetto dal Gestore credenziali di Windows.", "Windows Credential Manager protects your token.")}
        </p>
      </div>
    </div>
    {status?.configured && !editing && <div className="flex flex-wrap items-center gap-2">
      <span className="rounded-md bg-emerald-950 px-2 py-1 text-sm text-emerald-300">{tr("Collegato", "Connected")}</span>
      <button type="button" className={button} disabled={busy} onClick={() => { setEditing(true); setMessage(""); }}>
        {tr("Sostituisci token", "Replace token")}
      </button>
      <button type="button" className={button} disabled={busy} onClick={() => void disconnect()}>
        {tr("Scollega CardTrader", "Disconnect CardTrader")}
      </button>
    </div>}
    {((status && !status.configured) || editing) && <form onSubmit={save} autoComplete="off" className="flex flex-wrap items-end gap-2">
      <label className="min-w-48 flex-1 text-sm text-slate-300">
        {tr("Token API dal profilo CardTrader", "API token from your CardTrader profile")}
        <input type="password" value={token} onChange={(event) => setToken(event.target.value)} maxLength={2560}
          disabled={busy} autoComplete="new-password" spellCheck={false}
          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-2" />
      </label>
      <button type="submit" className={button} disabled={busy || !token.trim()}>
        {busy ? tr("Verifica in corso…", "Verifying…") : tr("Verifica e salva", "Verify and save")}
      </button>
      {editing && <button type="button" className={button} disabled={busy} onClick={() => { setEditing(false); setToken(""); setError(""); }}>
        {tr("Annulla", "Cancel")}
      </button>}
    </form>}
    {message && <p role="status" className="text-sm text-emerald-300">{message}</p>}
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
  </section>;
}
