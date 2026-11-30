import { memo, useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CardImage } from "../../components/CardImage";
import type { ScryfallSearchResult } from "../../types";
import { artworkKey, englishArtwork, originalArtwork, scryfallNamedFallback } from "./artwork";
import { ManaPips } from "./ManaPips";
import type { DuelCard, DuelEdition } from "./types";

const lookups = new Map<string, Promise<ScryfallSearchResult[]>>();
function loadEnglish(edition: DuelEdition, exact: boolean, localOnly: boolean) {
  const key = [edition.oracle_id, edition.set, edition.number, exact, localOnly].join("|");
  const cached = lookups.get(key);
  if (cached) return cached;
  if (lookups.size >= 256) lookups.delete(lookups.keys().next().value!);
  const result = invoke<ScryfallSearchResult[]>("duel_english_art", {
    identity: { set: edition.set, number: edition.number, name: edition.name, oracle_id: edition.oracle_id },
    exact, localOnly,
  }).catch(() => []);
  lookups.set(key, result);
  // Reuse concurrent lookups and let a later session retry after the network changes.
  void result.then((rows) => {
    if (!rows.length) window.setTimeout(() => { if (lookups.get(key) === result) lookups.delete(key); }, 60_000);
  });
  return result;
}

export function StylizedCardFallback({ info, face = 0 }: { info: DuelCard["info"]; face?: number }) {
  const title = info.edition?.faces[face]?.name || info.name || "Carta Magic";
  const typeLine = info.type_line || "";
  const oracle = info.edition?.faces[face]?.oracle || info.oracle || "";
  const manaCost = info.mana_cost || "";
  const isCreature = typeLine.toLowerCase().includes("creature") || typeLine.toLowerCase().includes("creatura");
  const isLand = typeLine.toLowerCase().includes("land") || typeLine.toLowerCase().includes("terra");
  const isArtifact = typeLine.toLowerCase().includes("artifact") || typeLine.toLowerCase().includes("artefatto");
  const isPlaneswalker = typeLine.toLowerCase().includes("planeswalker");

  const typeIcon = isLand ? "🏞️" : isCreature ? "⚔️" : isPlaneswalker ? "✨" : isArtifact ? "⚙️" : "📜";

  return (
    <div className="duel-card-stylized-fallback" title={oracle ? `${title}\n${typeLine}\n\n${oracle}` : title}>
      <div className="fallback-header">
        <span className="fallback-title">{title}</span>
        {manaCost && <ManaPips cost={manaCost} size="xs" />}
      </div>
      <div className="fallback-art-box">
        <span className="fallback-art-icon">{typeIcon}</span>
      </div>
      <div className="fallback-typeline">
        <span>{typeLine || "Permanente"}</span>
      </div>
      <div className="fallback-oracle">
        <p>{oracle || "—"}</p>
      </div>
      {isCreature && (info.power !== undefined && info.toughness !== undefined) && (
        <div className="fallback-pt">
          {info.power}/{info.toughness}
        </div>
      )}
    </div>
  );
}

interface Props { info: DuelCard["info"]; face: number; privateCard: boolean; zoom?: boolean }

function Artwork({ info, face, privateCard: _privateCard, zoom }: Props) {
  const [failed, setFailed] = useState<string[]>([]);
  const [same, setSame] = useState<ScryfallSearchResult[] | null>(null);
  const [other, setOther] = useState<ScryfallSearchResult[] | null>(null);
  const edition = info.edition;
  const original = originalArtwork(info, face);
  const namedFallback = info.name ? { printing: null, image: scryfallNamedFallback(info.name) } : null;
  const candidates = [
    ...(original ? [original] : []),
    ...(edition && same ? englishArtwork(edition, same, face, true) : []),
    ...(edition && other ? englishArtwork(edition, other, face, false) : []),
    ...(namedFallback ? [namedFallback] : []),
  ];
  const candidate = candidates.find((item) => !failed.includes(artworkKey(item)));
  const next = edition?.oracle_id && !candidate ? same === null ? "same" : other === null ? "other" : null : null;
  const candidateKey = candidate && artworkKey(candidate);
  const unavailable = useCallback(() => {
    if (candidateKey) setFailed((old) => old.includes(candidateKey) ? old : [...old, candidateKey]);
  }, [candidateKey]);
  useEffect(() => {
    if (!edition || !next) return;
    let live = true;
    void loadEnglish(edition, next === "same", false).then((rows) => {
      if (live) (next === "same" ? setSame : setOther)(rows);
    });
    return () => { live = false; };
  }, [edition, next]);

  const title = edition?.faces[face]?.name || info.name;
  const neutral = <StylizedCardFallback info={info} face={face} />;

  return candidate
    ? <CardImage key={candidateKey} scryfallId={candidate.printing} remoteUrl={candidate.image} alt={title}
      cacheOnly={false} size={zoom ? "large" : "small"}
      onUnavailable={unavailable} placeholder={neutral} />
    : neutral;
}

export const DuelArtwork = memo(function DuelArtwork(props: Props) {
  const { info, face, privateCard, zoom } = props;
  return <Artwork key={[info.printing, info.image, info.edition?.oracle_id, face, privateCard, zoom].join("|")} {...props} />;
}, (a, b) => a.face === b.face && a.privateCard === b.privateCard && a.zoom === b.zoom
  && a.info.name === b.info.name && a.info.printing === b.info.printing && a.info.image === b.info.image
  && a.info.edition?.oracle_id === b.info.edition?.oracle_id
  && a.info.edition?.faces[a.face]?.image === b.info.edition?.faces[b.face]?.image);
