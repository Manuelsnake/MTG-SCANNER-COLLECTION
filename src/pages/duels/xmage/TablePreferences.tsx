import { useEffect, useRef, useState } from "react";
import { Music } from "lucide-react";
import { FANTASY_TRACKS } from "../audio";
import { readPlaylist, writePlaylist, type LocalTrack } from "./playlist";
import type * as Nexus from "./nexus/runtime";

const storagePrefix = "manateca-duels-table:";
const tracks = FANTASY_TRACKS.filter((track, index, all) => all.findIndex(entry => entry.file === track.file) === index);
const presets = [
  { id: "ruins", it: "Rovine astrali", en: "Astral ruins" },
  { id: "library", it: "Biblioteca d’ombra", en: "Shadow library" },
  { id: "ember", it: "Valle delle braci", en: "Ember valley" },
  { id: "grove", it: "Bosco delle cascate", en: "Waterfall grove" },
  { id: "custom", it: "Immagine personale", en: "Personal image" },
  { id: "original", it: "Tema originale", en: "Original theme" },
] as const;

function readPreference(key: string, fallback: string) {
  try { return localStorage.getItem(storagePrefix + key) ?? fallback; }
  catch { return fallback; }
}

function savePreference(key: string, value: string) {
  try { localStorage.setItem(storagePrefix + key, value); } catch { /* Private storage may be unavailable. */ }
}

function usePreference(key: string, fallback: string) {
  const [value, setValue] = useState(() => readPreference(key, fallback));
  return [value, (next: string) => {
    setValue(next);
    savePreference(key, next);
  }] as const;
}

export function useTablePlaymat() {
  const [mats, setMats] = useState<Nexus.FieldMat[]>(() => {
    const defaults = [readPreference("preset", "ember"), "library", "ember", "grove"].map((preset, slot) => ({
      preset, opacity: slot === 0 ? readPreference("opacity", "1") : "1",
      brightness: slot === 0 ? readPreference("brightness", "1.04") : "1.08",
      fit: slot === 0 ? readPreference("fit", "cover") : "cover",
    }));
    try {
      const saved = JSON.parse(readPreference("field-mats", "null"));
      return Array.isArray(saved) && saved.length === defaults.length ? saved : defaults;
    } catch { return defaults; }
  });
  const [field, setField] = useState(0);
  function update(slot: number, patch: Partial<Nexus.FieldMat>) {
    setMats(previous => {
      const next = previous.map((mat, index) => index === slot ? { ...mat, ...patch } : mat);
      savePreference("field-mats", JSON.stringify(next));
      return next;
    });
  }
  return { mats, field, setField, mat: mats[field], update };
}

export function TablePreferences({ italian, playmat, runtime, tokenPileLimit, setTokenPileLimit, simpleTheme, setSimpleTheme, graphicsProfile, setGraphicsProfile }: {
  italian: boolean;
  playmat: ReturnType<typeof useTablePlaymat>;
  runtime: typeof Nexus;
  tokenPileLimit: number;
  setTokenPileLimit: (limit: number) => void;
  simpleTheme: boolean; setSimpleTheme: (value: boolean) => void;
  graphicsProfile: "full" | "light" | "minimal";
  setGraphicsProfile: (value: "full" | "light" | "minimal") => void;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const resume = useRef(false);
  const [trackId, setTrackId] = usePreference("track", tracks[0].id);
  const [volume, setVolume] = usePreference("volume", "0.35");
  const [muted, setMuted] = usePreference("mute", "no");
  const [playlist, setPlaylist] = useState<LocalTrack[]>([]);
  const [localUrl, setLocalUrl] = useState<{ id: string; url: string }>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [effects, setEffects] = useState(() => runtime.getEffectsVolume());
  const tr = (it: string, en: string) => italian ? it : en;
  const builtIn = tracks.find(track => track.id === trackId);
  const local = playlist.find(track => track.id === trackId);
  const source = builtIn?.file ?? (local ? (local.id === localUrl?.id ? localUrl.url : undefined) : pending ? undefined : tracks[0].file);

  useEffect(() => {
    let active = true;
    void readPlaylist().then(items => { if (active) setPlaylist(items); }).catch(() => {
      if (active) setError(italian ? "Playlist locale non disponibile." : "Local playlist unavailable.");
    }).finally(() => { if (active) setPending(false); });
    return () => { active = false; };
  }, [italian]);
  useEffect(() => {
    if (!local) { setLocalUrl(undefined); return; }
    const url = URL.createObjectURL(local.file);
    setLocalUrl({ id: local.id, url });
    return () => URL.revokeObjectURL(url);
  }, [local]);
  useEffect(() => { if (audio.current) audio.current.volume = Number(volume); }, [volume]);
  useEffect(() => {
    if (!resume.current || !source) return;
    resume.current = false;
    void audio.current?.play().catch(() => {});
  }, [source]);

  async function saveTracks(next: LocalTrack[], selected: string) {
    setPending(true);
    setError("");
    try {
      await writePlaylist(next);
      setPlaylist(next);
      setTrackId(selected);
    } catch {
      setError(tr("Impossibile salvare la playlist locale.", "Could not save the local playlist."));
    } finally { setPending(false); }
  }

  function addTracks(files: File[]) {
    if (files.length === 0) return;
    if (files.length + playlist.length > 12 || files.some(file => !file.type.startsWith("audio/") || file.size > 32 * 1024 * 1024)) {
      setError(tr("La playlist accetta fino a 12 file audio, ciascuno fino a 32 MB.", "The playlist accepts up to 12 audio files of up to 32 MB each."));
      return;
    }
    const added = files.map(file => ({ id: crypto.randomUUID(), file }));
    void saveTracks([...playlist, ...added], added[0].id);
  }

  function pickTrack(id: string, keepPlaying = false) {
    resume.current = keepPlaying;
    setTrackId(id);
  }

  return <details className="nexus-table-preferences">
    <summary className="duel-button"><Music size={14} aria-hidden="true" /><span>{tr("Sfondo e musica", "Playmat and music")}</span></summary>
    <div className="duel-panel">
      <fieldset>
        <legend>{tr("Preferenze del tavolo", "Table preferences")}</legend>
        <label>{tr("Tema", "Theme")}
          <select value={simpleTheme ? "simple" : "arcane"} onChange={event => setSimpleTheme(event.currentTarget.value === "simple")}>
            <option value="arcane">{tr("Arcano", "Arcane")}</option>
            <option value="simple">{tr("Semplice", "Simple")}</option>
          </select>
        </label>
        <label>{tr("Campo avversario", "Opponent battlefield")}
          <select value={playmat.field} onChange={event => playmat.setField(Number(event.currentTarget.value))}>
            <option value={0}>{tr("Scegli un campo", "Choose a battlefield")}</option>
            {[1, 2, 3].map(slot => <option key={slot} value={slot}>{tr(`Avversario ${slot}`, `Opponent ${slot}`)}</option>)}
          </select>
        </label>
        {playmat.field > 0 && <PlaymatFields key={playmat.field} italian={italian} playmat={playmat} runtime={runtime} slot={playmat.field} />}
        <label>{tr("Profilo grafico", "Graphics profile")}
          <select aria-label={tr("Profilo grafico", "Graphics profile")} value={graphicsProfile} onChange={event => {
            const v = event.currentTarget.value;
            setGraphicsProfile(v === "minimal" ? "minimal" : v === "light" ? "light" : "full");
          }}>
            <option value="full">{tr("Completo (Animazioni raffinate)", "Full (Refined animations)")}</option>
            <option value="light">{tr("Leggero (Animazioni ridotte · Portatili)", "Light (Reduced animations · Laptops)")}</option>
            <option value="minimal">{tr("Minimo (Essenziale · Massima fluidità)", "Minimal (Essential · Maximum smoothness)")}</option>
          </select>
        </label>
        <label>{tr("Pedine per pila", "Tokens per pile")}
          <select value={tokenPileLimit} onChange={event => setTokenPileLimit(Number(event.currentTarget.value))}>
            {[5, 10, 20, 50, 100, 250].map(limit => <option value={limit} key={limit}>{limit}</option>)}
          </select>
        </label>
      </fieldset>
      <fieldset>
        <legend>{tr("Musica ambientale", "Ambient music")}</legend>
        <label>{tr("Traccia", "Track")}
          <select value={builtIn || local ? trackId : tracks[0].id} onChange={event =>
            pickTrack(event.currentTarget.value, Boolean(audio.current && !audio.current.paused))}>
            {tracks.map(item => <option key={item.id} value={item.id}>{italian ? item.nameIt : item.nameEn}</option>)}
            {playlist.map(item => <option key={item.id} value={item.id}>{item.file.name}</option>)}
          </select>
        </label>
        {builtIn && <p className="duel-muted">{builtIn.composer} · {builtIn.license}</p>}
        <label>{tr("Aggiungi file alla playlist", "Add files to playlist")}
          <input type="file" accept="audio/*" multiple disabled={pending} onChange={event => {
            addTracks(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = "";
          }} />
        </label>
        {local && <button className="duel-button" type="button" disabled={pending} onClick={() =>
          void saveTracks(playlist.filter(item => item.id !== local.id), tracks[0].id)}>
          {tr("Rimuovi dalla playlist", "Remove from playlist")}
        </button>}
        <div className="nexus-preference-sliders">
          <label>{tr("Volume musica", "Music volume")}
            <input type="range" min="0" max="1" step="0.05" value={volume} onChange={event => setVolume(event.currentTarget.value)} />
          </label>
          <label>{tr("Silenzia musica", "Mute music")}
            <input type="checkbox" checked={muted === "yes"} onChange={event => setMuted(event.currentTarget.checked ? "yes" : "no")} />
          </label>
        </div>
        <audio ref={audio} controls loop={!local || playlist.length < 2} muted={muted === "yes"} preload="none" src={source || undefined}
          onPlay={runtime.stopAmbientSynth}
          onEnded={() => {
            const index = playlist.findIndex(item => item.id === trackId);
            if (index >= 0 && playlist.length > 1) pickTrack(playlist[(index + 1) % playlist.length].id, true);
          }}
        />
        <label>{tr("Volume effetti sonori", "Sound effects volume")}
          <input type="range" min="0" max="1" step="0.05" value={effects} onChange={event => {
            const value = Number(event.currentTarget.value);
            runtime.setEffectsVolume(value);
            setEffects(value);
          }} />
        </label>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </div>
  </details>;
}


type VisualProps = { italian: boolean; runtime: typeof Nexus };

export function PlaymatFields({ italian, playmat, runtime, slot }: VisualProps & { playmat: ReturnType<typeof useTablePlaymat>; slot: number }) {
  const tr = (it: string, en: string) => italian ? it : en;
  const mat = playmat.mats[slot];
  const [error, setError] = useState("");
  const image = mat.preset === "custom" ? runtime.getFieldImage(slot) : undefined;
  async function importImage(file: File) {
    setError("");
    try {
      await runtime.importFieldImage(slot, file);
      if (slot === 0) runtime.selectNexusPlaymat("classic");
      playmat.update(slot, { preset: "custom" });
    } catch {
      setError(tr("Immagine non valida. Usa un file immagine fino a 15 MB.", "Invalid image. Use an image file up to 15 MB."));
    }
  }
  return <div className="duel-appearance-fields">
    <div className="duel-seat-mat duel-playmat-preview" data-field-mat={mat.preset} aria-label={tr("Anteprima campo", "Battlefield preview")} style={{
      "--duel-room-mat": image ? `url("${image}")` : undefined,
      "--duel-room-fit": mat.fit, "--duel-room-position": `${mat.x ?? 50}% ${mat.y ?? 50}%`,
      "--duel-room-zoom": Number(mat.zoom ?? 100) / 100, "--duel-room-light": mat.brightness,
      "--duel-room-opacity": mat.opacity,
    } as React.CSSProperties} />
        <label>{tr("Sfondo", "Playmat")}
          <select aria-label={tr("Sfondo", "Playmat")} value={mat.preset}
            onChange={event => {
              if (slot === 0) runtime.selectNexusPlaymat("classic");
              playmat.update(slot, { preset: event.currentTarget.value });
            }}>
            {presets.map(item => <option key={item.id} value={item.id}>{italian ? item.it : item.en}</option>)}
          </select>
        </label>
        <label>{tr("Importa sfondo", "Import playmat")}
          <input type="file" accept="image/*" onChange={event => {
            const file = event.currentTarget.files?.[0];
            if (file) void importImage(file);
            event.currentTarget.value = "";
          }} />
        </label>
        <label>{tr("Adattamento", "Image fit")}
          <select value={mat.fit} onChange={event => playmat.update(slot, { fit: event.currentTarget.value })}>
            <option value="cover">{tr("Riempi", "Fill")}</option>
            <option value="contain">{tr("Immagine intera", "Fit")}</option>
          </select>
        </label>
        <div className="nexus-preference-sliders">
          {([
            ["x", "Posizione orizzontale", "Horizontal position", "50", "0", "100"],
            ["y", "Posizione verticale", "Vertical position", "50", "0", "100"],
            ["zoom", "Scala del tappetino", "Playmat scale", "100", "100", "180"],
          ] as const).map(([key, it, en, fallback, min, max]) =>
            <label key={key}>{tr(it, en)}
              <input type="range" min={min} max={max} value={mat[key] ?? fallback}
                onChange={event => playmat.update(slot, { [key]: event.currentTarget.value })} />
            </label>)}
          <label>{tr("Opacità", "Opacity")}
            <input type="range" min="0" max="1" step="0.05" value={mat.opacity} onChange={event => playmat.update(slot, { opacity: event.currentTarget.value })} />
          </label>
          <label>{tr("Luminosità", "Brightness")}
            <input type="range" min="0.3" max="1" step="0.05" value={mat.brightness} onChange={event => playmat.update(slot, { brightness: event.currentTarget.value })} />
          </label>
        </div>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function SleeveFields({ italian, runtime }: VisualProps) {
  const tr = (it: string, en: string) => italian ? it : en;
  const [sleeve, setSleeve] = useState(() => runtime.getNexusSleeve());
  const [error, setError] = useState("");
  async function importImage(file: File) {
    setError("");
    try {
      await runtime.importNexusImage("sleeve", file);
      setSleeve(runtime.getNexusSleeve());
    } catch {
      setError(tr("Immagine non valida. Usa un file immagine fino a 15 MB.", "Invalid image. Use an image file up to 15 MB."));
    }
  }
  return <div className="duel-appearance-fields">
        <label>{tr("Dorso del grimorio", "Library sleeve")}
          <select value={sleeve.id} onChange={event => {
            runtime.selectNexusSleeve(event.currentTarget.value as Nexus.SleeveId);
            setSleeve(runtime.getNexusSleeve());
          }}>
            <option value="classic">{tr("Sigillo lunare", "Lunar seal")}</option>
            <option value="midnight">{tr("Ossidiana", "Obsidian")}</option>
            <option value="wood">{tr("Archivio", "Archive")}</option>
            <option value="nebula">{tr("Portale", "Portal")}</option>
            <option value="ember">{tr("Brace", "Ember")}</option>
            {runtime.hasNexusCustomSleeve() && <option value="custom">{tr("Personale", "Custom")}</option>}
          </select>
        </label>
        <div className="mana-sleeve-preview" aria-label={tr("Anteprima dorso", "Sleeve preview")}
          style={sleeve.imageUrl ? { backgroundImage: `url("${sleeve.imageUrl}")` } : { background: sleeve.css, color: sleeve.accent }}>
          {sleeve.emblem}
        </div>
        <label>{tr("Importa dorso", "Import sleeve")}
          <input type="file" accept="image/*" onChange={event => {
            const file = event.currentTarget.files?.[0];
            if (file) void importImage(file);
            event.currentTarget.value = "";
          }} />
        </label>
        <button className="duel-button" type="button" onClick={() => {
          runtime.resetNexusSleeve();
          setSleeve(runtime.getNexusSleeve());
        }}>{tr("Ripristina dorso", "Reset sleeve")}</button>
    {error && <p role="alert">{error}</p>}
  </div>;
}
