import { WorkspaceHeading } from "../components/WorkspaceHeading";
import React, { useMemo, useState } from "react";
import {
  Calendar,
  Compass,
  Layers,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";
import type { ScryfallSet } from "../types";
import { useI18n } from "../i18n";

interface SetExplorerPageProps {
  sets: ScryfallSet[];
  isLoading: boolean;
  onRefreshSets: () => Promise<void>;
  onSelectSet: (set: ScryfallSet) => void;
}

export const SetExplorerPage: React.FC<SetExplorerPageProps> = ({
  sets,
  isLoading,
  onRefreshSets,
  onSelectSet,
}) => {
  const { t } = useI18n();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedType, setSelectedType] = useState<string>("all");
  const [paperOnly, setPaperOnly] = useState(true);
  const [sortBy, setSortBy] = useState<"release_desc" | "release_asc" | "name_asc" | "cards_desc">("release_desc");
  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleRefresh = async () => {
    try {
      setIsRefreshing(true);
      await onRefreshSets();
    } finally {
      setIsRefreshing(false);
    }
  };

  // Filter & sort sets
  const filteredSets = useMemo(() => {
    let result = [...sets];

    // Paper only filter
    if (paperOnly) {
      result = result.filter((s) => !s.digital);
    }

    // Set type filter
    if (selectedType !== "all") {
      if (selectedType === "expansion") {
        result = result.filter((s) => s.set_type === "expansion");
      } else if (selectedType === "core") {
        result = result.filter((s) => s.set_type === "core");
      } else if (selectedType === "masters") {
        result = result.filter((s) => s.set_type === "masters" || s.set_type === "masterpiece");
      } else if (selectedType === "commander") {
        result = result.filter((s) => s.set_type === "commander");
      } else if (selectedType === "promo") {
        result = result.filter((s) => s.set_type === "promo" || s.set_type === "box");
      } else if (selectedType === "token") {
        result = result.filter((s) => s.set_type === "token" || s.set_type === "memorabilia");
      } else if (selectedType === "draft_innovation") {
        result = result.filter((s) => s.set_type === "draft_innovation");
      } else if (selectedType === "digital") {
        result = result.filter((s) => s.digital);
      }
    }

    // Search query filter
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      result = result.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.code.toLowerCase().includes(q)
      );
    }

    // Sorting
    result.sort((a, b) => {
      if (sortBy === "release_desc") {
        return (b.released_at || "").localeCompare(a.released_at || "");
      }
      if (sortBy === "release_asc") {
        return (a.released_at || "").localeCompare(b.released_at || "");
      }
      if (sortBy === "name_asc") {
        return a.name.localeCompare(b.name);
      }
      if (sortBy === "cards_desc") {
        return b.card_count - a.card_count;
      }
      return 0;
    });

    return result;
  }, [sets, searchQuery, selectedType, paperOnly, sortBy]);

  // Total statistics
  const stats = useMemo(() => {
    const totalCount = sets.length;
    const totalCards = sets.reduce((acc, s) => acc + s.card_count, 0);
    return { totalCount, totalCards };
  }, [sets]);

  const getTypeBadge = (type: string, isDigital?: boolean | null) => {
    if (isDigital) {
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-sky-500/10 text-sky-400 border border-sky-500/20">
          Digital
        </span>
      );
    }
    switch (type) {
      case "expansion":
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
            {t("setExplorer.expansions")}
          </span>
        );
      case "core":
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/20">
            {t("setExplorer.core")}
          </span>
        );
      case "masters":
      case "masterpiece":
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-purple-500/10 text-purple-400 border border-purple-500/20">
            {t("setExplorer.masters")}
          </span>
        );
      case "commander":
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-teal-500/10 text-teal-400 border border-teal-500/20">
            {t("setExplorer.commander")}
          </span>
        );
      case "promo":
      case "box":
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-500/10 text-rose-400 border border-rose-500/20">
            {t("setExplorer.promos")}
          </span>
        );
      case "token":
      case "memorabilia":
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-500/10 text-slate-400 border border-slate-500/20">
            {t("setExplorer.tokens")}
          </span>
        );
      default:
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-800 text-slate-400 border border-slate-700 capitalize">
            {type.replace("_", " ")}
          </span>
        );
    }
  };

  return (
    <div className="space-y-4">
      <WorkspaceHeading chapter="Scryfall" title={t("setExplorer.title")} description={t("setExplorer.subtitle")}
        icon={<Compass />} actions={<button type="button" onClick={handleRefresh} disabled={isRefreshing || isLoading}
          className="workspace-button"><RefreshCw size={16} className={isRefreshing ? "animate-spin" : ""} />{t("setExplorer.refreshSets")}</button>} />
      <dl className="workspace-metrics">
        <div><dt>{t("setExplorer.totalSets")}</dt><dd>{stats.totalCount}</dd></div>
        <div><dt>{t("setExplorer.totalCardsReleased")}</dt><dd>{stats.totalCards.toLocaleString()}</dd></div>
      </dl>

      {/* Filter & Search Bar */}
      <div className="workspace-toolbar space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          {/* Search Input */}
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder={t("setExplorer.searchPlaceholder")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-slate-950 border border-slate-800 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-200"
              >
                Clear
              </button>
            )}
          </div>

          {/* Type Dropdown */}
          <select
            value={selectedType}
            onChange={(e) => setSelectedType(e.target.value)}
            className="px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">{t("setExplorer.allTypes")}</option>
            <option value="expansion">{t("setExplorer.expansions")}</option>
            <option value="core">{t("setExplorer.core")}</option>
            <option value="masters">{t("setExplorer.masters")}</option>
            <option value="commander">{t("setExplorer.commander")}</option>
            <option value="promo">{t("setExplorer.promos")}</option>
            <option value="token">{t("setExplorer.tokens")}</option>
            <option value="draft_innovation">{t("setExplorer.draftInnovation")}</option>
            <option value="digital">{t("setExplorer.digital")}</option>
          </select>

          {/* Sort Dropdown */}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
            className="px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
          >
            <option value="release_desc">{t("setExplorer.sortByReleaseDesc")}</option>
            <option value="release_asc">{t("setExplorer.sortByReleaseAsc")}</option>
            <option value="name_asc">{t("setExplorer.sortByNameAsc")}</option>
            <option value="cards_desc">{t("setExplorer.sortByCardsDesc")}</option>
          </select>

          {/* Paper Only Toggle */}
          <button
            type="button"
            onClick={() => setPaperOnly(!paperOnly)}
            className={`px-3 py-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors border ${
              paperOnly
                ? "bg-indigo-600/20 text-indigo-300 border-indigo-500/30"
                : "bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{t("setExplorer.paperOnly")}</span>
          </button>
        </div>

        {/* Counter of matching sets */}
        <div className="flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-slate-800/60">
          <div>
            Visualizzazione di <span className="font-semibold text-slate-200">{filteredSets.length}</span> set
          </div>
          <div>
            {t("setExplorer.cacheRefreshed")}
          </div>
        </div>
      </div>

      {/* Sets Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {Array.from({ length: 15 }).map((_, i) => (
            <div
              key={i}
              className="h-44 rounded-xl bg-slate-900/60 border border-slate-800 animate-pulse p-5 flex flex-col justify-between"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-slate-800" />
                <div className="space-y-2 flex-1">
                  <div className="h-4 bg-slate-800 rounded w-3/4" />
                  <div className="h-3 bg-slate-800 rounded w-1/2" />
                </div>
              </div>
              <div className="h-3 bg-slate-800 rounded w-1/3" />
            </div>
          ))}
        </div>
      ) : filteredSets.length === 0 ? (
        <div className="p-12 text-center rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
          <div className="w-12 h-12 rounded-full bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
            <Search className="w-6 h-6" />
          </div>
          <h3 className="text-base font-semibold text-slate-200">
            {t("setExplorer.noSetsFound")}
          </h3>
          <button
            onClick={() => {
              setSearchQuery("");
              setSelectedType("all");
              setPaperOnly(false);
            }}
            className="px-4 py-2 rounded-lg bg-slate-800 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors"
          >
            Azzera Filtri
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {filteredSets.map((s) => (
            <div
              key={s.id}
              onClick={() => onSelectSet(s)}
              className="group relative bg-slate-900/90 hover:bg-slate-800/90 border border-slate-800 hover:border-indigo-500/50 rounded-xl p-5 flex flex-col justify-between transition-all duration-200 cursor-pointer shadow-md hover:shadow-indigo-500/10 hover:-translate-y-1"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  {/* Set Icon */}
                  <div className="w-10 h-10 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center shrink-0 p-2 group-hover:border-indigo-500/40 transition-colors">
                    {s.icon_svg_uri ? (
                      <img
                        src={s.icon_svg_uri}
                        alt={s.name}
                        className="w-full h-full object-contain filter invert opacity-90 group-hover:opacity-100"
                        loading="lazy"
                      />
                    ) : (
                      <Compass className="w-5 h-5 text-indigo-400" />
                    )}
                  </div>

                  {/* Code badge */}
                  <span className="px-2 py-0.5 rounded font-mono text-xs font-bold bg-slate-950 text-indigo-400 border border-indigo-500/20 uppercase tracking-wider">
                    {s.code}
                  </span>
                </div>

                {/* Name */}
                <div>
                  <h3 className="font-bold text-slate-100 text-sm group-hover:text-indigo-300 transition-colors line-clamp-2">
                    {s.name}
                  </h3>
                  <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                    {getTypeBadge(s.set_type, s.digital)}
                  </div>
                </div>
              </div>

              {/* Bottom stats */}
              <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
                <div className="flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-500" />
                  <span>{s.released_at ? s.released_at.slice(0, 4) : "—"}</span>
                </div>
                <div className="flex items-center gap-1 font-medium text-slate-300">
                  <Layers className="w-3.5 h-3.5 text-slate-500" />
                  <span>{s.card_count} {t("common.collections").toLowerCase() ? "" : ""} carte</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
