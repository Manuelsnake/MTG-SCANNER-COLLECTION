import React, { useEffect, useState } from "react";
import { AlertCircle, ArrowRight, Check, PackageCheck, X } from "lucide-react";
import type {
  AddScryfallCardInput,
  CollectionSummary,
  Location,
  WishlistItem,
} from "../types";
import { useI18n } from "../i18n";

interface MoveToInventoryModalProps {
  item: WishlistItem | null;
  isOpen: boolean;
  onClose: () => void;
  locations: Location[];
  collections: CollectionSummary[];
  onConfirm: (wishlistId: string, input: AddScryfallCardInput) => Promise<void>;
}

export const MoveToInventoryModal: React.FC<MoveToInventoryModalProps> = ({
  item,
  isOpen,
  onClose,
  locations,
  collections,
  onConfirm,
}) => {
  const { t } = useI18n();
  const [quantity, setQuantity] = useState(1);
  const [condition, setCondition] = useState("NM");
  const [finish, setFinish] = useState("nonfoil");
  const [language, setLanguage] = useState("en");
  const [locationId, setLocationId] = useState<string>("");
  const [selectedCollections, setSelectedCollections] = useState<string[]>([]);
  const [purchasePrice, setPurchasePrice] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (item) {
      setQuantity(item.desired_quantity || 1);
      setCondition(item.condition_target || "NM");
      setFinish(item.preferred_finish || "nonfoil");
      setLanguage(item.preferred_language || "en");
      setPurchasePrice(
        item.estimated_price_eur
          ? (item.estimated_price_eur / 100).toFixed(2)
          : ""
      );
      setNotes(item.notes || "");
      setLocationId("");
      setSelectedCollections([]);
      setError(null);
    }
  }, [item]);

  if (!isOpen || !item) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (quantity < 1) {
      setError("Quantity must be at least 1");
      return;
    }

    try {
      setIsSubmitting(true);
      setError(null);

      const parsedPriceCents = purchasePrice
        ? Math.round(parseFloat(purchasePrice.replace(",", ".")) * 100)
        : null;

      const input: AddScryfallCardInput = {
        scryfall_id: item.scryfall_id,
        oracle_id: item.oracle_id,
        card_name: item.card_name,
        printed_name: item.printed_name,
        set_code: item.set_code,
        collector_number: item.collector_number,
        set_name: item.set_name,
        rarity: item.rarity,
        mana_cost: item.mana_cost,
        type_line: item.type_line,
        image_url: item.image_url,
        image_small: item.image_small,
        quantity,
        language,
        finish,
        condition,
        purchase_price: parsedPriceCents,
        currency: "EUR",
        location_id: locationId || null,
        notes: notes || null,
        collection_ids: selectedCollections,
      };

      await onConfirm(item.id, input);
      onClose();
    } catch (err) {
      console.error("Failed to move wishlist item to inventory:", err);
      setError(String(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleCollection = (id: string) => {
    setSelectedCollections((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              <PackageCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-100">
                {t("wishlist.moveToInventoryTitle")}
              </h2>
              <p className="text-xs text-slate-400">
                {t("wishlist.moveToInventoryDesc")}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Card Brief */}
        <div className="px-6 py-4 bg-slate-950/60 border-b border-slate-800/80 flex items-center gap-4">
          {item.image_small && (
            <img
              src={item.image_small}
              alt={item.card_name}
              className="w-12 h-16 object-cover rounded shadow"
            />
          )}
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-slate-100 truncate">
              {item.printed_name || item.card_name}
            </div>
            {item.printed_name && item.printed_name !== item.card_name && (
              <div className="text-xs text-slate-400 truncate">
                {item.card_name}
              </div>
            )}
            <div className="flex items-center gap-2 mt-1 text-xs text-slate-400">
              <span className="px-1.5 py-0.5 rounded bg-slate-800 font-mono text-slate-300">
                {item.set_code.toUpperCase()} #{item.collector_number}
              </span>
              <span>{item.set_name}</span>
            </div>
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 flex-1">
          {error && (
            <div className="p-3 bg-red-950/50 border border-red-800/80 rounded-lg flex items-center gap-2 text-xs text-red-200">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            {/* Quantity */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {t("wishlist.quantityToMove")}
              </label>
              <input
                type="number"
                min="1"
                max={item.desired_quantity || 99}
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
                required
              />
              <span className="text-[10px] text-slate-500">
                Desiderate in wishlist: {item.desired_quantity}
              </span>
            </div>

            {/* Condition */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {t("common.condition")}
              </label>
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
              >
                <option value="NM">Near Mint (NM)</option>
                <option value="SP">Slightly Played (SP / LP)</option>
                <option value="MP">Moderately Played (MP)</option>
                <option value="HP">Heavily Played (HP)</option>
                <option value="PO">Poor / Damaged (PO)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            {/* Finish */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {t("common.finish")}
              </label>
              <select
                value={finish}
                onChange={(e) => setFinish(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
              >
                <option value="nonfoil">{t("common.nonfoil")}</option>
                <option value="foil">{t("common.foil")}</option>
                <option value="etched">{t("common.etched")}</option>
              </select>
            </div>

            {/* Language */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {t("common.language")}
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
              >
                <option value="en">English (EN)</option>
                <option value="it">Italiano (IT)</option>
                <option value="ja">Japanese (JA)</option>
                <option value="de">German (DE)</option>
                <option value="fr">French (FR)</option>
                <option value="es">Spanish (ES)</option>
                <option value="pt">Portuguese (PT)</option>
                <option value="ko">Korean (KO)</option>
                <option value="ru">Russian (RU)</option>
                <option value="zhs">Simplified Chinese (ZHS)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            {/* Storage Location */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {t("wishlist.selectLocation")}
              </label>
              <select
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
              >
                <option value="">{t("common.unassigned")}</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name} ({loc.location_type})
                  </option>
                ))}
              </select>
            </div>

            {/* Purchase Price (Optional) */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Prezzo di Acquisto Effettivo (€)
              </label>
              <input
                type="text"
                placeholder="0.00"
                value={purchasePrice}
                onChange={(e) => setPurchasePrice(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {/* Collections Selection */}
          {collections.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {t("wishlist.selectCollection")}
              </label>
              <div className="flex flex-wrap gap-2 max-h-28 overflow-y-auto p-2 bg-slate-950 border border-slate-800 rounded-lg">
                {collections.map((col) => {
                  const isChecked = selectedCollections.includes(col.id);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => toggleCollection(col.id)}
                      className={`px-2.5 py-1 rounded text-xs flex items-center gap-1.5 transition-colors ${
                        isChecked
                          ? "bg-indigo-600 text-white font-medium"
                          : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      {isChecked && <Check className="w-3 h-3" />}
                      <span>{col.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Notes */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              {t("common.notes")}
            </label>
            <input
              type="text"
              placeholder={t("wishlist.notesPlaceholder")}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {/* Footer Actions */}
          <div className="pt-4 border-t border-slate-800 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-slate-800 transition-colors"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-500 flex items-center gap-2 transition-all shadow-md shadow-indigo-600/30 disabled:opacity-50"
            >
              <span>{t("wishlist.confirmMove")}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
