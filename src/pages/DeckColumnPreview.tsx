import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CardImage } from "../components/CardImage";
import { cardFaces } from "../components/cardFactsData";
import type { ScryfallSearchResult } from "../types";

const margin = 12;
const gap = 8;
const aspect = 63 / 88;

export function DeckColumnPreview({ anchor, card }: { anchor: HTMLElement; card: ScryfallSearchResult }) {
  const faces = cardFaces(card).flatMap((face) => {
    const image = face.image_uris;
    const url = image?.large || image?.png || image?.normal || image?.small;
    return url ? [{ url, name: face.printed_name || face.name }] : [];
  });
  const images = faces.length > 1 ? faces : [{
    url: faces[0]?.url || card.image_url,
    name: faces[0]?.name || card.printed_name || card.name,
  }];
  const count = images.length;
  const [position, setPosition] = useState<{ left: number; top: number; width: number }>();

  useLayoutEffect(() => {
    const update = () => {
      const { clientWidth, clientHeight } = document.documentElement;
      const rect = anchor.getBoundingClientRect();
      if (!anchor.isConnected || rect.bottom <= 0 || rect.top >= clientHeight || rect.right <= 0 || rect.left >= clientWidth) {
        setPosition(undefined);
        return;
      }
      const maxHeight = Math.min(440, clientHeight - margin * 2);
      const spacing = gap * (count - 1);
      const preferredWidth = Math.min(maxHeight * aspect * count + spacing, clientWidth - margin * 2);
      const right = clientWidth - rect.right - margin * 2;
      const left = rect.left - margin * 2;
      const onRight = right >= preferredWidth || (left < preferredWidth && right >= left);
      const available = onRight ? right : left;
      const beside = available >= Math.min(preferredWidth, 90 * count + spacing);
      const width = beside ? Math.min(preferredWidth, available) : preferredWidth;
      const height = (width - spacing) / count / aspect;
      const x = beside ? (onRight ? rect.right + margin : rect.left - margin - width) : rect.left;
      const y = beside ? rect.top : clientHeight - rect.bottom >= rect.top ? rect.bottom + margin : rect.top - height - margin;
      setPosition({
        left: Math.max(margin, Math.min(x, clientWidth - width - margin)),
        top: Math.max(margin, Math.min(y, clientHeight - height - margin)),
        width,
      });
    };
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [anchor, count]);

  if (!position) return null;
  return createPortal(
    <div aria-hidden="true" className="deck-column-preview" style={{ ...position, gap }}>
      {images.map(({ url, name }, index) => (
        <div key={url ?? card.scryfall_id} className="deck-column-preview-image">
          <PreviewFace cardId={card.scryfall_id} url={url} name={name}
            thumbnail={index === 0 ? anchor.querySelector("img")?.currentSrc : undefined} />
        </div>
      ))}
    </div>,
    document.body,
  );
}

function PreviewFace({ cardId, url, name, thumbnail }: { cardId: string; url?: string | null; name: string; thumbnail?: string }) {
  const [loaded, setLoaded] = useState(false);
  return <>
    {thumbnail && <img src={thumbnail} alt="" className="deck-column-preview-thumb" />}
    <div className={`deck-column-preview-detail${!thumbnail || loaded ? " is-ready" : ""}`}
      onLoad={(event) => { if (event.target instanceof HTMLImageElement) setLoaded(true); }}>
      <CardImage scryfallId={cardId} remoteUrl={url} alt={name} size="large" className="w-full h-full" />
    </div>
  </>;
}
