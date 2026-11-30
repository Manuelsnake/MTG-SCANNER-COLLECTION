import { useState, useEffect } from "react";
import {
  Volume2,
  VolumeX,
  Music,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Check,
  Settings2,
} from "lucide-react";
import { fantasyAudio, FANTASY_TRACKS, type TrackInfo } from "./audio";
import type { Translator } from "./types";

interface Props {
  tr: Translator;
  variant?: "topbar" | "full";
  activeArenaId?: string;
}

export function AudioControlWidget({ tr, variant = "topbar", activeArenaId }: Props) {
  const [status, setStatus] = useState(() => fantasyAudio.getStatus());
  const [openPopover, setOpenPopover] = useState(false);

  // Sync state whenever audio engine updates
  const refresh = () => setStatus(fantasyAudio.getStatus());

  useEffect(() => {
    if (activeArenaId) {
      fantasyAudio.onArenaChange(activeArenaId);
      refresh();
    }
  }, [activeArenaId]);

  const handleToggleEnable = () => {
    fantasyAudio.setEnabled(!status.enabled);
    refresh();
  };

  const handleToggleMute = () => {
    fantasyAudio.setMuted(!status.muted);
    refresh();
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    fantasyAudio.setVolume(val);
    refresh();
  };

  const handleSelectTrack = (trackId: string) => {
    fantasyAudio.setTrack(trackId);
    refresh();
  };

  const handleToggleAutoArena = () => {
    fantasyAudio.setAutoMatchArena(!status.autoMatchArena);
    refresh();
  };

  const currentTrack: TrackInfo = status.currentTrack;

  if (variant === "full") {
    return (
      <div className="duel-audio-full-panel">
        <div className="duel-audio-header">
          <div className="duel-audio-title">
            <Music size={20} className="text-amber-400" />
            <div>
              <h3 style={{ margin: 0, fontSize: "1.05rem", fontWeight: 700, color: "#f8fafc" }}>
                {tr("Colonna Sonora Fantasy", "Fantasy Ambient Soundtrack")}
              </h3>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "#94a3b8" }}>
                {tr("Sintesi audio d'atmosfera 100% offline — zero traffico di rete", "100% offline atmospheric audio synthesis — zero network traffic")}
              </p>
            </div>
          </div>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <button
              type="button"
              className="duel-button"
              onClick={() => fantasyAudio.playTestTone()}
              style={{ padding: "0.38rem 0.85rem", fontSize: "0.8rem", color: "#38bdf8", borderColor: "#0284c7" }}
              title={tr("Riproduce un breve rintocco sonoro per verificare l'audio nelle casse", "Play short chime to test audio")}
            >
              🎵 {tr("Test Audio", "Test Audio")}
            </button>
            <button
              type="button"
              className={`duel-audio-power-btn ${status.enabled ? "is-active" : ""}`}
              onClick={handleToggleEnable}
              title={status.enabled ? tr("Disattiva musica", "Turn off music") : tr("Attiva musica", "Turn on music")}
            >
              {status.enabled ? <Pause size={16} /> : <Play size={16} />}
              <span>{status.enabled ? tr("Musica Attiva", "Music On") : tr("Musica Disattivata", "Music Off")}</span>
            </button>
          </div>
        </div>

        {/* Master Volume & Mute */}
        <div className="duel-audio-controls-row">
          <button
            type="button"
            className={`duel-icon-btn ${status.muted ? "is-muted" : ""}`}
            onClick={handleToggleMute}
            title={status.muted ? tr("Riattiva volume", "Unmute") : tr("Muto", "Mute")}
          >
            {status.muted || status.volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>

          <div style={{ flex: 1, display: "flex", alignItems: "center", gap: "0.6rem" }}>
            <span style={{ fontSize: "0.75rem", color: "#94a3b8", minWidth: "2.8rem" }}>
              {tr("Volume", "Volume")}:
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={status.volume}
              onChange={handleVolumeChange}
              className="duel-volume-slider"
              aria-label={tr("Volume musica", "Music volume")}
            />
            <span style={{ fontSize: "0.8rem", color: "#cbd5e1", minWidth: "2.4rem", textAlign: "right" }}>
              {Math.round(status.volume * 100)}%
            </span>
          </div>
        </div>

        {/* Currently playing track spotlight */}
        <div className="duel-audio-spotlight">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <span className="duel-audio-badge">{tr("Traccia attiva", "Active track")}</span>
              <h4 style={{ margin: "0.25rem 0 0 0", fontSize: "1.1rem", color: "#fef08a" }}>
                {tr(currentTrack.nameIt, currentTrack.nameEn)}
              </h4>
              <p style={{ margin: "0.2rem 0 0 0", fontSize: "0.82rem", color: "#94a3b8", fontStyle: "italic" }}>
                {tr(currentTrack.descriptionIt, currentTrack.descriptionEn)}
              </p>
            </div>
            <div style={{ display: "flex", gap: "0.4rem" }}>
              <button
                type="button"
                className="duel-audio-nav-btn"
                onClick={() => { fantasyAudio.prevTrack(); refresh(); }}
                title={tr("Traccia precedente", "Previous track")}
              >
                <SkipBack size={16} />
              </button>
              <button
                type="button"
                className="duel-audio-nav-btn"
                onClick={() => { fantasyAudio.nextTrack(); refresh(); }}
                title={tr("Traccia successiva", "Next track")}
              >
                <SkipForward size={16} />
              </button>
            </div>
          </div>

          <label className="duel-audio-auto-label">
            <input
              type="checkbox"
              checked={status.autoMatchArena}
              onChange={handleToggleAutoArena}
            />
            <span>{tr("Cambia traccia automaticamente all'arena selezionata", "Auto-match track to current arena setting")}</span>
          </label>
        </div>

        {/* 10 Tracks Grid */}
        <div className="duel-audio-tracks-grid">
          {FANTASY_TRACKS.map((t) => {
            const isSelected = t.id === status.trackId;
            return (
              <button
                key={t.id}
                type="button"
                className={`duel-audio-track-card ${isSelected ? "selected" : ""}`}
                onClick={() => handleSelectTrack(t.id)}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontWeight: 650, color: isSelected ? "#38bdf8" : "#f1f5f9", fontSize: "0.88rem" }}>
                    {tr(t.nameIt, t.nameEn)}
                  </span>
                  {isSelected && <Check size={14} className="text-sky-400" />}
                </div>
                <span style={{ fontSize: "0.72rem", color: "#94a3b8", textAlign: "left", lineHeight: 1.25 }}>
                  {tr(t.descriptionIt, t.descriptionEn)}
                </span>
                <span style={{ fontSize: "0.66rem", color: "#facc15", textAlign: "left", marginTop: "0.2rem" }}>
                  👤 {t.composer} &bull; <span style={{ color: "#38bdf8" }}>{t.license}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Variant: "topbar" (Direct 1-click ON/OFF + Settings gear dropdown popover)
  return (
    <div style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
      <div className={`duel-arena-top-btn-group ${status.enabled && !status.muted ? "is-audio-playing" : ""}`} style={{ display: "inline-flex", alignItems: "stretch", borderRadius: "0.5rem", overflow: "hidden", border: "1px solid rgba(148, 163, 184, 0.25)" }}>
        <button
          type="button"
          className="duel-arena-top-btn"
          style={{ border: "none", borderRadius: 0, paddingRight: "0.5rem" }}
          onClick={handleToggleEnable}
          title={status.enabled ? tr("Disattiva musica (1 clic)", "Turn off music (1 click)") : tr("Attiva musica (1 clic)", "Turn on music (1 click)")}
        >
          {status.enabled && !status.muted ? (
            <Volume2 size={15} className="text-amber-400 animate-pulse" />
          ) : (
            <VolumeX size={15} className="text-slate-400" />
          )}
          <span style={{ fontSize: "0.82rem" }}>
            {status.enabled && !status.muted
              ? tr(currentTrack.nameIt, currentTrack.nameEn)
              : tr("Musica OFF", "Music OFF")}
          </span>
        </button>

        <button
          type="button"
          className="duel-arena-top-btn"
          style={{ border: "none", borderLeft: "1px solid rgba(148, 163, 184, 0.25)", borderRadius: 0, padding: "0 0.45rem" }}
          onClick={() => setOpenPopover(!openPopover)}
          title={tr("Impostazioni colonna sonora (volume, brani, test)", "Soundtrack settings (volume, tracks, test)")}
        >
          <Settings2 size={13} className="text-slate-300" />
        </button>
      </div>

      {openPopover && (
        <div className="duel-audio-popover animate-fade-in">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.6rem" }}>
            <span style={{ fontWeight: 700, fontSize: "0.85rem", color: "#f8fafc" }}>
              🎵 {tr("Colonna Sonora Fantasy", "Soundtrack")}
            </span>
            <button
              type="button"
              className="duel-revealed-close-btn"
              onClick={() => setOpenPopover(false)}
            >
              ×
            </button>
          </div>

          <div style={{ display: "flex", gap: "0.4rem", marginBottom: "0.5rem" }}>
            <button
              type="button"
              className={`duel-audio-power-btn compact ${status.enabled ? "is-active" : ""}`}
              onClick={handleToggleEnable}
              style={{ flex: 1 }}
            >
              {status.enabled ? <Pause size={14} /> : <Play size={14} />}
              <span>{status.enabled ? tr("Attiva", "On") : tr("Disattivata", "Off")}</span>
            </button>
            <button
              type="button"
              className={`duel-icon-btn ${status.muted ? "is-muted" : ""}`}
              onClick={handleToggleMute}
              title={status.muted ? tr("Riattiva volume", "Unmute") : tr("Muto", "Mute")}
            >
              {status.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
          </div>

          <button
            type="button"
            className="duel-button"
            onClick={() => fantasyAudio.playTestTone()}
            style={{ width: "100%", padding: "0.3rem 0.5rem", fontSize: "0.74rem", marginBottom: "0.6rem", color: "#38bdf8", borderColor: "#0284c7" }}
            title={tr("Riproduce un breve rintocco sonoro per verificare l'audio nelle casse", "Play short chime to test audio")}
          >
            🎵 {tr("Test Audio (Rintocco)", "Test Audio (Chime)")}
          </button>

          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.65rem" }}>
            <span style={{ fontSize: "0.72rem", color: "#94a3b8" }}>{tr("Vol", "Vol")}:</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={status.volume}
              onChange={handleVolumeChange}
              className="duel-volume-slider"
            />
            <span style={{ fontSize: "0.72rem", color: "#cbd5e1", minWidth: "2rem", textAlign: "right" }}>
              {Math.round(status.volume * 100)}%
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: "0.5rem" }}>
            <label style={{ fontSize: "0.72rem", color: "#94a3b8" }}>{tr("Traccia", "Track")}:</label>
            <select
              value={status.trackId}
              onChange={(e) => handleSelectTrack(e.target.value)}
              className="duel-audio-select"
            >
              {FANTASY_TRACKS.map((t) => (
                <option key={t.id} value={t.id}>
                  {tr(t.nameIt, t.nameEn)}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  );
}
