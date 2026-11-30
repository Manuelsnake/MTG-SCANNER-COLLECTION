import React, { useEffect, useMemo, useState } from "react";
import { Maximize2 } from "lucide-react";
import { Modal } from "./Modal";
import { CardImage } from "./CardImage";
import { CardFaceToggle, ImageZoomModal, printableFaces } from "./ImageZoomModal";
import { InventoryCardFacts } from "./CardFacts";
import { CardAvailabilityPanel } from "./CardAvailabilityPanel";
import { useI18n } from "../i18n";
import type { InventoryItemDetail } from "../types";

interface CardZoomModalProps {
  item: InventoryItemDetail | null;
  onClose: () => void;
  onChangePrinting?: () => void;
}

export const CardZoomModal: React.FC<CardZoomModalProps> = ({
  item,
  onClose,
  onChangePrinting,
}) => {
  const { t } = useI18n();
  const [activeFaceIndex, setActiveFaceIndex] = useState<number>(0);
  const [isLightboxOpen, setIsLightboxOpen] = useState<boolean>(false);

  const parsedFaces = useMemo(() => printableFaces(item?.card_faces), [item?.card_faces]);
  useEffect(() => {
    setActiveFaceIndex(0);
    setIsLightboxOpen(false);
  }, [item?.id, item?.printing_id]);

  const currentImageUrl = useMemo(() => {
    if (parsedFaces && parsedFaces[activeFaceIndex]) {
      const face = parsedFaces[activeFaceIndex];
      return (
        face.image_uris?.large ||
        face.image_uris?.normal ||
        face.image_uris?.small ||
        item?.image_url
      );
    }
    return item?.image_url || item?.image_small;
  }, [parsedFaces, activeFaceIndex, item]);

  if (!item) return null;

  const modalTitle =
    item.printed_name && item.printed_name !== item.card_name
      ? `${item.printed_name} (${item.card_name})`
      : item.card_name;

  return (
    <>
      <Modal
        isOpen={!!item}
        onClose={onClose}
        title={modalTitle}
        maxWidth="max-w-4xl"
      >
        <div className="flex flex-col sm:flex-row gap-6 items-center sm:items-start">
          {/* Card Artwork with Face Toggle & Lightbox Trigger */}
          <div className="w-64 shrink-0 sm:w-72">
          <div
            className="relative aspect-[2.5/3.5] rounded-2xl overflow-hidden border border-slate-700 shadow-2xl bg-slate-950 group cursor-pointer hover:border-indigo-500/70 transition-all"
            onClick={() => setIsLightboxOpen(true)}
            title={t("inventory.clickToZoom")}
          >
            <CardImage
              scryfallId={item.scryfall_id}
              remoteUrl={currentImageUrl}
              alt={item.card_name}
              size="normal"
              className="w-full h-full group-hover:scale-105 transition-transform duration-300"
            />

            {/* Hover overlay hint */}
            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1.5 pointer-events-none">
              <div className="p-2 rounded-full bg-black/80 text-white shadow-lg border border-white/20">
                <Maximize2 className="w-5 h-5 text-indigo-300" />
              </div>
              <span className="text-[11px] font-semibold text-white bg-black/75 px-2 py-0.5 rounded shadow">
                {t("cardZoom.fullImage")}
              </span>
            </div>

          </div>
          {parsedFaces && <CardFaceToggle index={activeFaceIndex} count={parsedFaces.length}
            onFlip={() => setActiveFaceIndex((previous) => (previous + 1) % parsedFaces.length)} />}
          <CardAvailabilityPanel inventoryItemId={item.id} />
          </div>

          {/* Card Metadata */}
          <div className="flex-1 min-w-0 space-y-4 text-xs w-full">
            <div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-lg font-bold text-slate-100">
                    {item.printed_name || item.card_name}
                  </h3>
                  {item.printed_name && item.printed_name !== item.card_name && (
                    <p className="text-xs text-indigo-300 italic mt-0.5">
                      Oracle Name: <span className="text-slate-200 font-semibold">{item.card_name}</span>
                    </p>
                  )}
                </div>
                {item.mana_cost && (
                  <span className="font-mono text-sm px-2 py-0.5 rounded bg-slate-800 text-indigo-300 font-bold shrink-0">
                    {item.mana_cost}
                  </span>
                )}
              </div>
              <p className="text-slate-400 mt-1">
                <span className="font-mono font-bold text-indigo-400 uppercase">
                  {item.set_code}
                </span>{" "}
                #{item.collector_number} • {item.set_name}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 p-3 bg-slate-950/60 rounded-lg border border-slate-800">
              <div>
                <span className="text-slate-400 block text-[11px]">{t("common.quantity")}</span>
                <span className="text-slate-100 font-bold text-sm">{item.quantity}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">{t("common.finish")}</span>
                <span
                  className={`capitalize font-bold text-xs ${
                    item.finish === "foil"
                      ? "text-amber-400"
                      : item.finish === "etched"
                      ? "text-purple-400"
                      : "text-slate-200"
                  }`}
                >
                  {item.finish === "foil"
                    ? t("common.foil")
                    : item.finish === "etched"
                    ? t("common.etched")
                    : t("common.nonfoil")}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">{t("common.condition")}</span>
                <span className="font-bold text-emerald-400">{item.condition}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">{t("common.language")}</span>
                <span className="font-mono uppercase text-slate-200">{item.language}</span>
              </div>
            </div>

            {onChangePrinting && <button type="button" onClick={onChangePrinting}
              className="rounded-lg border border-indigo-500/50 bg-indigo-950 px-3 py-2 font-semibold text-indigo-100 hover:bg-indigo-900">
              {t("inventory.changePrinting")}
            </button>}
            <InventoryCardFacts item={item} />

            {item.notes && (
              <div className="p-2.5 rounded bg-slate-950/60 border border-slate-800 text-slate-300 italic text-[11px]">
                "{item.notes}"
              </div>
            )}

          </div>
        </div>
      </Modal>

      {/* Full Screen Lightbox Zoom Modal */}
      <ImageZoomModal
        isOpen={isLightboxOpen}
        onClose={() => setIsLightboxOpen(false)}
        cardName={item.card_name}
        printedName={item.printed_name}
        setCode={item.set_code}
        collectorNumber={item.collector_number}
        setName={item.set_name}
        lang={item.language}
        scryfallId={item.scryfall_id}
        imageUrl={item.image_url || item.image_small}
        cardFaces={item.card_faces}
        inventoryItem={item}
        onChangePrinting={onChangePrinting}
      />
    </>
  );
};
