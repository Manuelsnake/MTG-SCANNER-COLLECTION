import React, { useEffect, useMemo, useState } from "react";
import { ExternalLink, RefreshCw, X } from "lucide-react";
import { CardImage } from "./CardImage";
import { InventoryCardFacts } from "./CardFacts";
import { CardAvailabilityPanel } from "./CardAvailabilityPanel";
import { api } from "../services/api";
import { useI18n } from "../i18n";
import type { InventoryItemDetail, ScryfallCardFace } from "../types";
import { cardFaces as readCardFaces } from "./cardFactsData";

export function CardFaceToggle({ index, count, onFlip }: { index: number; count: number; onFlip: () => void }) {
  const { t } = useI18n();
  return <button type="button" onClick={onFlip}
    className="mx-auto mt-3 flex items-center gap-2 rounded-lg border border-indigo-500/50 bg-indigo-950 px-3 py-2 text-xs font-semibold text-indigo-100 hover:bg-indigo-900">
    <RefreshCw className="h-4 w-4" />
    {t("common.flipFace")}
    <span className="text-indigo-300">{index + 1}/{count}</span>
  </button>;
}

export function printableFaces(card_faces: ImageZoomModalProps["cardFaces"]) {
  const faces = readCardFaces({ card_faces });
  return faces.length > 1 && faces.every((face) =>
    face.image_uris?.large || face.image_uris?.normal || face.image_uris?.small
  ) ? faces : null;
}

export interface ImageZoomModalProps {
  isOpen: boolean;
  onClose: () => void;
  cardName: string;
  printedName?: string | null;
  setCode: string;
  collectorNumber: string;
  setName?: string | null;
  lang?: string | null;
  scryfallId?: string | null;
  imageUrl?: string | null;
  cardFaces?: ScryfallCardFace[] | string | null;
  inventoryItem?: InventoryItemDetail;
  onChangePrinting?: () => void;
}

export const ImageZoomModal: React.FC<ImageZoomModalProps> = ({
  isOpen,
  onClose,
  cardName,
  printedName,
  setCode,
  collectorNumber,
  setName,
  lang,
  scryfallId,
  imageUrl,
  cardFaces,
  inventoryItem,
  onChangePrinting,
}) => {
  const { t } = useI18n();
  const [activeFaceIndex, setActiveFaceIndex] = useState<number>(0);

  // Reset face index when card changes or modal opens
  useEffect(() => {
    setActiveFaceIndex(0);
  }, [scryfallId, isOpen]);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    if (isOpen) {
      window.addEventListener("keydown", handleKeyDown);
    }
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  // Parse card faces for double-faced / transform cards
  const parsedFaces = useMemo(() => printableFaces(cardFaces), [cardFaces]);

  // Determine current image URL based on active face
  const currentImageUrl = useMemo(() => {
    if (parsedFaces && parsedFaces[activeFaceIndex]) {
      const face = parsedFaces[activeFaceIndex];
      return (
        face.image_uris?.large ||
        face.image_uris?.normal ||
        face.image_uris?.small ||
        imageUrl
      );
    }
    if (imageUrl && imageUrl.includes("/normal/")) {
      return imageUrl.replace("/normal/", "/large/");
    }
    return imageUrl;
  }, [parsedFaces, activeFaceIndex, imageUrl]);

  // Active face name
  const currentDisplayName = useMemo(() => {
    if (parsedFaces && parsedFaces[activeFaceIndex]) {
      const face = parsedFaces[activeFaceIndex];
      return face.printed_name || face.name;
    }
    return printedName || cardName;
  }, [parsedFaces, activeFaceIndex, printedName, cardName]);

  if (!isOpen) return null;

  return (
    <div
      className="workspace-overlay fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        role="dialog" aria-modal="true" aria-label={currentDisplayName}
        className={`relative w-full flex flex-col max-h-[92dvh] ${inventoryItem ? "workspace-dialog max-w-4xl overflow-hidden" : "max-w-lg items-center overflow-y-auto"}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Bar */}
        <div className={inventoryItem
          ? "workspace-dialog-header shrink-0 w-full flex items-center justify-between gap-4 px-5 py-3.5 text-slate-200"
          : "card-preview-heading w-full flex items-center justify-between pb-3 text-slate-200"}
        >
          <div className="min-w-0 pr-2">
            <h3 className="font-bold text-sm sm:text-base text-slate-100 truncate">
              {currentDisplayName}
            </h3>
            <p className="text-xs text-slate-400 font-mono mt-0.5 truncate">
              <span className="text-indigo-400 font-bold uppercase">{setCode}</span>{" "}
              #{collectorNumber}
              {setName && ` • ${setName}`}
              {lang && ` • [${lang.toUpperCase()}]`}
            </p>
          </div>

          <button
            onClick={onClose}
            aria-label={t("common.close")}
            className="p-1.5 rounded-full bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors shrink-0 shadow-md"
            title={`${t("common.close")} (Esc)`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body Area */}
        <div className={inventoryItem ? "workspace-dialog-body flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-5 w-full" : "contents"}>
        <div className={inventoryItem ? "grid w-full items-start gap-5 md:grid-cols-[minmax(210px,0.84fr)_minmax(0,1.16fr)]" : "contents"}>
        <div className={inventoryItem ? "w-full min-w-0 space-y-2.5" : "w-full max-w-[420px]"}>
        <div className="relative w-full aspect-[2.5/3.5] max-h-[75vh] rounded-2xl overflow-hidden border border-slate-700/80 shadow-2xl bg-slate-950 flex items-center justify-center">
          <CardImage
            scryfallId={scryfallId}
            remoteUrl={currentImageUrl}
            alt={currentDisplayName}
            size="large"
            className="w-full h-full object-contain"
          />

        </div>
        {parsedFaces && <CardFaceToggle index={activeFaceIndex} count={parsedFaces.length}
          onFlip={() => setActiveFaceIndex((previous) => (previous + 1) % parsedFaces.length)} />}
        {inventoryItem && <CardAvailabilityPanel inventoryItemId={inventoryItem.id} />}
        </div>

        {inventoryItem && <div className="min-w-0 space-y-2.5">
          {onChangePrinting && <button type="button" onClick={onChangePrinting}
            className="rounded-lg border border-indigo-500/50 bg-indigo-950 px-3 py-2 text-xs font-semibold text-indigo-100 hover:bg-indigo-900">
            {t("inventory.changePrinting")}
          </button>}
          <InventoryCardFacts item={inventoryItem} />
        </div>}
        </div>
        </div>

        {/* Footer Link */}
        <div className={inventoryItem
          ? "workspace-dialog-footer shrink-0 w-full flex items-center justify-between gap-3 px-5 py-3 border-t border-slate-800/80 bg-slate-950/60 text-xs text-slate-400"
          : "w-full flex items-center justify-between pt-3 text-xs text-slate-400"}
        >
          <span className="text-[11px] text-slate-400">
            {t("common.pressEscToClose")}
          </span>
          {scryfallId && (
            <button
              type="button"
              onClick={() =>
                api.openExternalUrl(
                  `https://scryfall.com/card/${setCode.toLowerCase()}/${collectorNumber}`
                )
              }
              className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300 hover:underline transition-colors text-xs cursor-pointer"
            >
              <span>{t("common.viewOnScryfall")}</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
