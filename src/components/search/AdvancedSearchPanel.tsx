import React, { useState, useEffect } from "react";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  RotateCcw,
  Sparkles,
  SlidersHorizontal,
  Box,
} from "lucide-react";
import type { SearchFilterState, ScryfallSet, StorageBoxSummary } from "../../types";
import { buildScryfallQuery } from "./QueryBuilderSync";
import { api } from "../../services/api";
import { useI18n } from "../../i18n";

interface AdvancedSearchPanelProps {
  isOpen: boolean;
  onToggle: () => void;
  filterState: SearchFilterState;
  onChange: (updater: (prev: SearchFilterState) => SearchFilterState) => void;
  onClearAll: () => void;
}

const COMMON_TYPES = [
  "Creature",
  "Instant",
  "Sorcery",
  "Enchantment",
  "Artifact",
  "Planeswalker",
  "Land",
  "Legendary",
];

const RARITY_OPTIONS = [
  { id: "common", label: "Common", color: "text-slate-300 border-slate-600" },
  { id: "uncommon", label: "Uncommon", color: "text-cyan-400 border-cyan-700/60" },
  { id: "rare", label: "Rare", color: "text-amber-400 border-amber-700/60" },
  { id: "mythic", label: "Mythic", color: "text-orange-400 border-orange-700/60" },
  { id: "special", label: "Special", color: "text-purple-400 border-purple-700/60" },
  { id: "bonus", label: "Bonus", color: "text-pink-400 border-pink-700/60" },
];

const WUBRG_COLORS = [
  { code: "W", label: "W", name: "White", bg: "bg-amber-100/90 text-slate-900 border-amber-300" },
  { code: "U", label: "U", name: "Blue", bg: "bg-blue-600 text-white border-blue-400" },
  { code: "B", label: "B", name: "Black", bg: "bg-slate-800 text-slate-200 border-slate-600" },
  { code: "R", label: "R", name: "Red", bg: "bg-red-600 text-white border-red-400" },
  { code: "G", label: "G", name: "Green", bg: "bg-emerald-600 text-white border-emerald-400" },
];

const NUMERIC_OPS = [
  { op: "<=", label: "≤" },
  { op: "=", label: "=" },
  { op: ">=", label: "≥" },
  { op: "<", label: "<" },
  { op: ">", label: ">" },
  { op: "!=", label: "≠" },
];

export const AdvancedSearchPanel: React.FC<AdvancedSearchPanelProps> = ({
  isOpen,
  onToggle,
  filterState,
  onChange,
  onClearAll,
}) => {
  const { t } = useI18n();
  const [sets, setSets] = useState<ScryfallSet[]>([]);
  const [boxes, setBoxes] = useState<StorageBoxSummary[]>([]);
  const [copiedQuery, setCopiedQuery] = useState(false);
  const [customTypeInput, setCustomTypeInput] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    // Load sets and storage boxes lazily when panel is opened
    api.getScryfallSets().then(setSets).catch(() => {});
    api.getStorageBoxes().then(setBoxes).catch(() => {});
  }, [isOpen]);

  const liveQuery = buildScryfallQuery(filterState);

  const handleCopyQuery = () => {
    if (!liveQuery) return;
    navigator.clipboard.writeText(liveQuery);
    setCopiedQuery(true);
    setTimeout(() => setCopiedQuery(false), 2000);
  };

  const toggleType = (typeName: string) => {
    onChange((prev) => {
      const exists = prev.types.includes(typeName);
      return {
        ...prev,
        types: exists ? prev.types.filter((t) => t !== typeName) : [...prev.types, typeName],
      };
    });
  };

  const addCustomType = () => {
    const trimmed = customTypeInput.trim();
    if (!trimmed) return;
    onChange((prev) => {
      if (prev.types.includes(trimmed)) return prev;
      return { ...prev, types: [...prev.types, trimmed] };
    });
    setCustomTypeInput("");
  };

  const toggleColor = (code: string) => {
    onChange((prev) => {
      // If currently colorless mode, switch to contains mode
      const nextMode = prev.colorMode === "colorless" ? "contains" : prev.colorMode;
      const exists = prev.colors.includes(code);
      return {
        ...prev,
        colorMode: nextMode,
        colors: exists ? prev.colors.filter((c) => c !== code) : [...prev.colors, code],
      };
    });
  };

  const toggleColorless = () => {
    onChange((prev) => {
      if (prev.colorMode === "colorless") {
        return { ...prev, colorMode: "contains", colors: [] };
      }
      return { ...prev, colorMode: "colorless", colors: [] };
    });
  };

  const toggleIdentity = (code: string) => {
    onChange((prev) => {
      const nextMode = prev.identityMode === "colorless" ? "commander" : prev.identityMode;
      const exists = prev.colorIdentity.includes(code);
      return {
        ...prev,
        identityMode: nextMode,
        colorIdentity: exists ? prev.colorIdentity.filter((c) => c !== code) : [...prev.colorIdentity, code],
      };
    });
  };

  const toggleIdentityColorless = () => {
    onChange((prev) => {
      if (prev.identityMode === "colorless") {
        return { ...prev, identityMode: "commander", colorIdentity: [] };
      }
      return { ...prev, identityMode: "colorless", colorIdentity: [] };
    });
  };

  const toggleRarity = (rarityId: string) => {
    onChange((prev) => {
      const exists = prev.rarities.includes(rarityId);
      return {
        ...prev,
        rarities: exists ? prev.rarities.filter((r) => r !== rarityId) : [...prev.rarities, rarityId],
      };
    });
  };

  return (
    <div className="bg-slate-900/90 border border-slate-800 rounded-xl overflow-hidden shadow-lg transition-all duration-200">
      {/* Header bar toggle */}
      <div
        onClick={onToggle}
        className="px-4 py-2.5 flex items-center justify-between cursor-pointer hover:bg-slate-800/60 transition-colors select-none"
      >
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-indigo-400" />
          <span className="text-sm font-semibold text-slate-200">
            {t("search.advancedFilters")}
          </span>
          <span className="text-xs text-slate-400 hidden sm:inline">
            — {t("search.filtersSubtitle")}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClearAll();
            }}
            className="text-xs text-slate-400 hover:text-red-400 flex items-center gap-1 px-2 py-0.5 rounded-sm hover:bg-slate-800 transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            <span>{t("search.reset")}</span>
          </button>
          {isOpen ? (
            <ChevronUp className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          )}
        </div>
      </div>

      {/* Collapsible Content */}
      {isOpen && (
        <div className="p-4 border-t border-slate-800/80 space-y-5 bg-slate-950/40">
          {/* Grid Layout of Filter Sections */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* 1. Card Types & Supertypes */}
            <div className="space-y-2.5">
              <label className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <span>{t("search.cardTypes")}</span>
              </label>
              <div className="flex flex-wrap gap-1.5">
                {COMMON_TYPES.map((typeName) => {
                  const active = filterState.types.includes(typeName);
                  return (
                    <button
                      key={typeName}
                      type="button"
                      onClick={() => toggleType(typeName)}
                      className={`px-2 py-1 rounded-md text-xs font-medium border transition-all cursor-pointer ${
                        active
                          ? "bg-indigo-600 text-white border-indigo-500 shadow-xs"
                          : "bg-slate-900 text-slate-400 border-slate-800 hover:border-slate-700 hover:text-slate-200"
                      }`}
                    >
                      {typeName}
                    </button>
                  );
                })}
              </div>

              {/* Custom type input */}
              <div className="flex gap-1.5 pt-1">
                <input
                  type="text"
                  placeholder={t("search.customSubtypePlaceholder")}
                  value={customTypeInput}
                  onChange={(e) => setCustomTypeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addCustomType();
                    }
                  }}
                  className="flex-1 bg-slate-900 border border-slate-800 rounded-md px-2.5 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-hidden focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={addCustomType}
                  className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700 cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            {/* 2. Color (c:) & Identity (id:) */}
            <div className="space-y-3">
              {/* Card Color (c:) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    {t("search.cardColor")}
                  </label>
                  <select
                    value={filterState.colorMode}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        colorMode: e.target.value as any,
                      }))
                    }
                    className="bg-slate-900 border border-slate-800 rounded text-[11px] text-slate-300 px-1.5 py-0.5 focus:outline-hidden focus:border-indigo-500 cursor-pointer"
                  >
                    <option value="contains">{t("search.modeContains")}</option>
                    <option value="exact">{t("search.modeExact")}</option>
                    <option value="at_least_one">{t("search.modeAtLeastOne")}</option>
                    <option value="exclude">{t("search.modeExclude")}</option>
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  {WUBRG_COLORS.map((c) => {
                    const active = filterState.colors.includes(c.code) && filterState.colorMode !== "colorless";
                    return (
                      <button
                        key={`c-${c.code}`}
                        type="button"
                        onClick={() => toggleColor(c.code)}
                        className={`w-7 h-7 rounded-full font-bold text-xs flex items-center justify-center border transition-all cursor-pointer ${
                          active
                            ? `${c.bg} ring-2 ring-indigo-400 ring-offset-1 ring-offset-slate-950 scale-105 shadow-md`
                            : "bg-slate-900 text-slate-500 border-slate-800 hover:border-slate-700 hover:text-slate-300"
                        }`}
                        title={c.name}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                  {/* Colorless button */}
                  <button
                    type="button"
                    onClick={toggleColorless}
                    className={`px-2 h-7 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                      filterState.colorMode === "colorless"
                        ? "bg-slate-300 text-slate-900 border-white ring-2 ring-indigo-400 ring-offset-1 ring-offset-slate-950 font-bold"
                        : "bg-slate-900 text-slate-500 border-slate-800 hover:border-slate-700 hover:text-slate-300"
                    }`}
                    title={t("search.colorless")}
                  >
                    C
                  </button>
                </div>
              </div>

              {/* Color Identity (id:) for Commander */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    {t("search.colorIdentity")}
                  </label>
                  <select
                    value={filterState.identityMode}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        identityMode: e.target.value as any,
                      }))
                    }
                    className="bg-slate-900 border border-slate-800 rounded text-[11px] text-slate-300 px-1.5 py-0.5 focus:outline-hidden focus:border-indigo-500 cursor-pointer"
                  >
                    <option value="commander">{t("search.modeCommander")}</option>
                    <option value="exact">{t("search.modeExact")}</option>
                    <option value="at_least_one">{t("search.modeAtLeastOne")}</option>
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  {WUBRG_COLORS.map((c) => {
                    const active = filterState.colorIdentity.includes(c.code) && filterState.identityMode !== "colorless";
                    return (
                      <button
                        key={`id-${c.code}`}
                        type="button"
                        onClick={() => toggleIdentity(c.code)}
                        className={`w-7 h-7 rounded-full font-bold text-xs flex items-center justify-center border transition-all cursor-pointer ${
                          active
                            ? `${c.bg} ring-2 ring-purple-400 ring-offset-1 ring-offset-slate-950 scale-105 shadow-md`
                            : "bg-slate-900 text-slate-500 border-slate-800 hover:border-slate-700 hover:text-slate-300"
                        }`}
                        title={`Identity: ${c.name}`}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={toggleIdentityColorless}
                    className={`px-2 h-7 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                      filterState.identityMode === "colorless"
                        ? "bg-slate-300 text-slate-900 border-white ring-2 ring-purple-400 ring-offset-1 ring-offset-slate-950 font-bold"
                        : "bg-slate-900 text-slate-500 border-slate-800 hover:border-slate-700 hover:text-slate-300"
                    }`}
                    title={t("search.identityColorless")}
                  >
                    C
                  </button>
                </div>
              </div>
            </div>

            {/* 3. Rarities & Set Selection */}
            <div className="space-y-3">
              {/* Rarities */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                  {t("search.rarity")}
                </label>
                <div className="grid grid-cols-3 gap-1">
                  {RARITY_OPTIONS.map((r) => {
                    const active = filterState.rarities.includes(r.id);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => toggleRarity(r.id)}
                        className={`px-2 py-1 rounded text-xs font-medium border text-center transition-all cursor-pointer ${
                          active
                            ? `bg-slate-800 ${r.color} shadow-xs font-bold ring-1 ring-indigo-500`
                            : "bg-slate-900 text-slate-500 border-slate-800 hover:border-slate-700 hover:text-slate-300"
                        }`}
                      >
                        {r.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Set Selector */}
              <div className="space-y-1.5 pt-1">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                  {t("search.set")}
                </label>
                <select
                  value={filterState.setCode}
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      setCode: e.target.value,
                    }))
                  }
                  className="w-full bg-slate-900 border border-slate-800 rounded-md px-2.5 py-1 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500 cursor-pointer shadow-inner"
                >
                  <option value="">{t("search.anySet")}</option>
                  {sets.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name} ({s.code.toUpperCase()})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* 4. Numeric Stats (CMC, POW, TOU, LOY) & Prices */}
            <div className="space-y-2.5">
              <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                {t("search.statsAndPrices")}
              </label>

              {/* CMC / Mana Value */}
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-slate-400 w-12 font-medium">CMC:</span>
                <select
                  value={filterState.cmcOp}
                  onChange={(e) => onChange((prev) => ({ ...prev, cmcOp: e.target.value }))}
                  className="bg-slate-900 border border-slate-800 rounded px-1.5 py-0.5 text-xs text-slate-300 cursor-pointer"
                >
                  {NUMERIC_OPS.map((o) => (
                    <option key={`cmc-${o.op}`} value={o.op}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  placeholder="e.g. 3"
                  value={filterState.cmcVal}
                  onChange={(e) => onChange((prev) => ({ ...prev, cmcVal: e.target.value }))}
                  className="w-16 bg-slate-900 border border-slate-800 rounded px-2 py-0.5 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500"
                />
              </div>

              {/* Power / Toughness */}
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-slate-400 w-12 font-medium">P / T:</span>
                <input
                  type="text"
                  placeholder="Pow"
                  value={filterState.powVal}
                  onChange={(e) => onChange((prev) => ({ ...prev, powVal: e.target.value }))}
                  className="w-14 bg-slate-900 border border-slate-800 rounded px-1.5 py-0.5 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500"
                />
                <span className="text-slate-600">/</span>
                <input
                  type="text"
                  placeholder="Tou"
                  value={filterState.touVal}
                  onChange={(e) => onChange((prev) => ({ ...prev, touVal: e.target.value }))}
                  className="w-14 bg-slate-900 border border-slate-800 rounded px-1.5 py-0.5 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500"
                />
              </div>

              {/* Price Range */}
              <div className="flex items-center gap-1.5 pt-1">
                <select
                  value={filterState.priceCurrency}
                  onChange={(e) =>
                    onChange((prev) => ({ ...prev, priceCurrency: e.target.value as any }))
                  }
                  className="bg-slate-900 border border-slate-800 rounded px-1.5 py-0.5 text-xs text-emerald-400 font-bold cursor-pointer"
                >
                  <option value="EUR">EUR (€)</option>
                  <option value="USD">USD ($)</option>
                </select>
                <input
                  type="number"
                  step="0.01"
                  placeholder="Min"
                  value={filterState.priceMin}
                  onChange={(e) => onChange((prev) => ({ ...prev, priceMin: e.target.value }))}
                  className="w-16 bg-slate-900 border border-slate-800 rounded px-1.5 py-0.5 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500"
                />
                <span className="text-slate-600">–</span>
                <input
                  type="number"
                  step="0.01"
                  placeholder="Max"
                  value={filterState.priceMax}
                  onChange={(e) => onChange((prev) => ({ ...prev, priceMax: e.target.value }))}
                  className="w-16 bg-slate-900 border border-slate-800 rounded px-1.5 py-0.5 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500"
                />
              </div>
            </div>
          </div>

          {/* Secondary Filter Row: Oracle Text, Artist, Language, Finish, Storage (if collection) */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-slate-800/60">
            {/* Oracle Text */}
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-400 uppercase">
                {t("search.oracleText")} (o:)
              </label>
              <input
                type="text"
                placeholder={t("search.oracleTextPlaceholder")}
                value={filterState.oracleText}
                onChange={(e) => onChange((prev) => ({ ...prev, oracleText: e.target.value }))}
                className="w-full bg-slate-900 border border-slate-800 rounded-md px-2.5 py-1 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500"
              />
            </div>

            {/* Artist */}
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-400 uppercase">
                {t("search.artist")} (a:)
              </label>
              <input
                type="text"
                placeholder={t("search.artistPlaceholder")}
                value={filterState.artist}
                onChange={(e) => onChange((prev) => ({ ...prev, artist: e.target.value }))}
                className="w-full bg-slate-900 border border-slate-800 rounded-md px-2.5 py-1 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500"
              />
            </div>

            {/* Finish & Language */}
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-400 uppercase">
                  {t("search.finish")}
                </label>
                <select
                  value={filterState.finish}
                  onChange={(e) => onChange((prev) => ({ ...prev, finish: e.target.value }))}
                  className="w-full bg-slate-900 border border-slate-800 rounded-md px-2 py-1 text-xs text-slate-300 cursor-pointer"
                >
                  <option value="all">{t("search.allFinishes")}</option>
                  <option value="nonfoil">Non-foil</option>
                  <option value="foil">Foil</option>
                  <option value="etched">Etched</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-400 uppercase">
                  {t("search.language")}
                </label>
                <select
                  value={filterState.language}
                  onChange={(e) => onChange((prev) => ({ ...prev, language: e.target.value }))}
                  className="w-full bg-slate-900 border border-slate-800 rounded-md px-2 py-1 text-xs text-slate-300 cursor-pointer"
                >
                  <option value="any">{t("scryfall.anyLanguage")}</option>
                  <option value="en">English (EN)</option>
                  <option value="it">Italian (IT)</option>
                  <option value="ja">Japanese (JA)</option>
                  <option value="de">German (DE)</option>
                  <option value="fr">French (FR)</option>
                  <option value="es">Spanish (ES)</option>
                  <option value="pt">Portuguese (PT)</option>
                  <option value="ru">Russian (RU)</option>
                  <option value="ko">Korean (KO)</option>
                  <option value="zhs">Simplified Chinese (ZHS)</option>
                  <option value="zht">Traditional Chinese (ZHT)</option>
                </select>
              </div>
            </div>

            {/* Collection-Specific Controls */}
            {filterState.scope === "collection" ? (
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-amber-400 uppercase flex items-center gap-1">
                    <Box className="w-3 h-3" />
                    <span>{t("search.storageBox")}</span>
                  </label>
                  <select
                    value={filterState.locationId}
                    onChange={(e) => onChange((prev) => ({ ...prev, locationId: e.target.value }))}
                    className="w-full bg-slate-900 border border-slate-800 rounded-md px-2 py-1 text-xs text-slate-300 cursor-pointer"
                  >
                    <option value="all">{t("search.allStorage")}</option>
                    <option value="unassigned">{t("storage.unassigned")}</option>
                    {boxes.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.location_type})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-amber-400 uppercase">
                    {t("search.quantity")}
                  </label>
                  <div className="flex items-center gap-1">
                    <select
                      value={filterState.quantityOp}
                      onChange={(e) => onChange((prev) => ({ ...prev, quantityOp: e.target.value }))}
                      className="bg-slate-900 border border-slate-800 rounded px-1 py-1 text-xs text-slate-300"
                    >
                      <option value=">=">≥</option>
                      <option value="=">=</option>
                      <option value=">">&gt;</option>
                      <option value="<=">≤</option>
                    </select>
                    <input
                      type="number"
                      placeholder="Qty"
                      value={filterState.quantityVal}
                      onChange={(e) => onChange((prev) => ({ ...prev, quantityVal: e.target.value }))}
                      className="w-14 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-xs text-slate-200"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-center p-3 text-xs text-slate-500 italic border border-dashed border-slate-800/80 rounded-md">
                {t("search.scryfallCatalogScopeActive")}
              </div>
            )}
          </div>

          {/* Bottom Live Query Preview Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-900/90 border border-slate-800">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span className="text-[11px] font-semibold text-slate-400 uppercase shrink-0">
                {t("search.scryfallSyntax")}:
              </span>
              <code className="text-xs font-mono text-indigo-300 truncate bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                {liveQuery || t("search.noFiltersApplied")}
              </code>
            </div>

            <button
              type="button"
              onClick={handleCopyQuery}
              disabled={!liveQuery}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs text-slate-200 border border-slate-700 transition-colors cursor-pointer shrink-0"
              title={t("search.copyQuerySyntax")}
            >
              {copiedQuery ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-400 font-medium">{t("search.copied")}</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-slate-400" />
                  <span>{t("search.copyQuery")}</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
