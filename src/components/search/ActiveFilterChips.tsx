import React from "react";
import { X, RotateCcw } from "lucide-react";
import type { SearchFilterState } from "../../types";
import { useI18n } from "../../i18n";

interface ActiveFilterChipsProps {
  filterState: SearchFilterState;
  onChange: (updater: (prev: SearchFilterState) => SearchFilterState) => void;
  onClearAll: () => void;
  activeCount: number;
}

export const ActiveFilterChips: React.FC<ActiveFilterChipsProps> = ({
  filterState,
  onChange,
  onClearAll,
  activeCount,
}) => {
  const { t } = useI18n();

  if (activeCount === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5 py-2">
      <span className="text-xs font-semibold text-slate-400 mr-1 flex items-center gap-1">
        <span>{t("search.activeFilters")}:</span>
        <span className="bg-indigo-900/60 text-indigo-300 px-1.5 py-0.2 rounded-full text-[10px] font-bold border border-indigo-700/50">
          {activeCount}
        </span>
      </span>

      {/* Types */}
      {filterState.types.map((type) => (
        <span
          key={`chip-type-${type}`}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-indigo-300 border border-indigo-700/50 shadow-xs"
        >
          <span>{type}</span>
          <button
            type="button"
            onClick={() =>
              onChange((prev) => ({
                ...prev,
                types: prev.types.filter((t) => t !== type),
              }))
            }
            className="hover:text-red-400 p-0.5 rounded-full"
            title={t("search.removeFilter")}
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}

      {/* Color Mode / Colors */}
      {filterState.colorMode === "colorless" ? (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-slate-300 border border-slate-600 shadow-xs">
          <span>{t("search.colorless")}</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, colorMode: "contains" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ) : filterState.colors.length > 0 ? (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-amber-300 border border-amber-700/50 shadow-xs">
          <span>
            {t("search.colors")}: {filterState.colors.join("")} ({filterState.colorMode})
          </span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, colors: [] }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ) : null}

      {/* Color Identity */}
      {filterState.identityMode === "colorless" ? (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-slate-300 border border-slate-600 shadow-xs">
          <span>{t("search.identityColorless")}</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, identityMode: "commander" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ) : filterState.colorIdentity.length > 0 ? (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-purple-300 border border-purple-700/50 shadow-xs">
          <span>
            {t("search.identity")}: {filterState.colorIdentity.join("")} ({filterState.identityMode})
          </span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, colorIdentity: [] }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ) : null}

      {/* Rarities */}
      {filterState.rarities.map((r) => (
        <span
          key={`chip-rarity-${r}`}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-emerald-300 border border-emerald-700/50 shadow-xs capitalize"
        >
          <span>{r}</span>
          <button
            type="button"
            onClick={() =>
              onChange((prev) => ({
                ...prev,
                rarities: prev.rarities.filter((item) => item !== r),
              }))
            }
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}

      {/* Set */}
      {filterState.setCode.trim() && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-cyan-300 border border-cyan-700/50 shadow-xs uppercase">
          <span>{t("search.set")}: {filterState.setCode}</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, setCode: "" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* CMC */}
      {filterState.cmcVal.trim() && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-blue-300 border border-blue-700/50 shadow-xs">
          <span>CMC {filterState.cmcOp} {filterState.cmcVal}</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, cmcVal: "" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Power */}
      {filterState.powVal.trim() && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-orange-300 border border-orange-700/50 shadow-xs">
          <span>Pow {filterState.powOp} {filterState.powVal}</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, powVal: "" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Toughness */}
      {filterState.touVal.trim() && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-teal-300 border border-teal-700/50 shadow-xs">
          <span>Tou {filterState.touOp} {filterState.touVal}</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, touVal: "" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Loyalty */}
      {filterState.loyVal.trim() && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-rose-300 border border-rose-700/50 shadow-xs">
          <span>Loy {filterState.loyOp} {filterState.loyVal}</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, loyVal: "" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Price */}
      {(filterState.priceMin.trim() || filterState.priceMax.trim()) && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-emerald-300 border border-emerald-700/50 shadow-xs">
          <span>
            {filterState.priceCurrency}{" "}
            {filterState.priceMin ? `>= ${filterState.priceMin}` : ""}{" "}
            {filterState.priceMax ? `<= ${filterState.priceMax}` : ""}
          </span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, priceMin: "", priceMax: "" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Finish */}
      {filterState.finish !== "all" && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-yellow-300 border border-yellow-700/50 shadow-xs capitalize">
          <span>{filterState.finish}</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, finish: "all" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Condition */}
      {filterState.condition !== "all" && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-indigo-300 border border-indigo-700/50 shadow-xs">
          <span>{filterState.condition}</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, condition: "all" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Language */}
      {filterState.language !== "any" && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-sky-300 border border-sky-700/50 shadow-xs uppercase">
          <span>Lang: {filterState.language}</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, language: "any" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Storage location */}
      {filterState.locationId !== "all" && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-amber-400 border border-amber-700/50 shadow-xs">
          <span>
            {filterState.locationId === "unassigned" ? t("storage.unassigned") : t("storage.assignedBox")}
          </span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, locationId: "all" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Quantity */}
      {filterState.quantityVal.trim() && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-lime-300 border border-lime-700/50 shadow-xs">
          <span>Qty {filterState.quantityOp} {filterState.quantityVal}</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, quantityVal: "" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Oracle Text */}
      {filterState.oracleText.trim() && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-slate-200 border border-slate-600 shadow-xs">
          <span>o:&quot;{filterState.oracleText}&quot;</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, oracleText: "" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Artist */}
      {filterState.artist.trim() && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-slate-800 text-slate-200 border border-slate-600 shadow-xs">
          <span>a:&quot;{filterState.artist}&quot;</span>
          <button
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, artist: "" }))}
            className="hover:text-red-400 p-0.5 rounded-full"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Clear All Button */}
      <button
        type="button"
        onClick={onClearAll}
        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-red-950/60 hover:bg-red-900/80 text-red-300 border border-red-700/50 transition-colors cursor-pointer shadow-xs ml-1"
        title={t("search.clearAll")}
      >
        <RotateCcw className="w-3 h-3" />
        <span>{t("search.clearAll")}</span>
      </button>
    </div>
  );
};
