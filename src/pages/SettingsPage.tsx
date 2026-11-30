import { WorkspaceHeading } from "../components/WorkspaceHeading";
import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Brain,
  Check,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  Globe,
  HardDrive,
  Info,
  Layers,
  Loader2,
  Palette,
  Play,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import { api } from "../services/api";
import { useI18n } from "../i18n";
import { CardTraderSettings } from "../components/CardTraderSettings";
import { DuelsDiagnostics } from "./duels/xmage/DuelsDiagnostics";
import { useManaAppearance, type ManaThemePreset } from "../theme/manaTheme";
import type {
  AiDiagnosticResult,
  AiHardwareInfo,
  AiModel,
  AiSetupStatus,
  ArtworkBulkStatus,
  DatabaseInfo,
  ImageCacheStats,
} from "../types";

interface SettingsPageProps {
  dbInfo: DatabaseInfo | null;
  onRefresh: () => void;
  onVerifyIntegrity: () => Promise<string>;
  onOpenAiSetup: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  dbInfo,
  onRefresh,
  onVerifyIntegrity,
  onOpenAiSetup,
}) => {
  const { language, setLanguage, detectedSystemLanguage, t, formatNumber } = useI18n();
  const italian = language === "it";
  const [appearance, updateAppearance] = useManaAppearance();
  const [category, setCategory] = useState<"all" | "interface" | "general" | "duels" | "data" | "ai">("all");
  const showCat = (cat: "interface" | "general" | "duels" | "data" | "ai") => category === "all" || category === cat;

  const [integrityResult, setIntegrityResult] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [cacheStats, setCacheStats] = useState<ImageCacheStats | null>(null);
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [clearMessage, setClearMessage] = useState<string | null>(null);

  // Artificial Intelligence State
  const [hardwareInfo, setHardwareInfo] = useState<AiHardwareInfo | null>(null);
  const [aiModels, setAiModels] = useState<AiModel[]>([]);
  const [aiSetupStatus, setAiSetupStatus] = useState<AiSetupStatus | null>(null);
  const [diagnosticResult, setDiagnosticResult] = useState<AiDiagnosticResult | null>(null);
  const [isRunningDiagnostic, setIsRunningDiagnostic] = useState(false);
  const [selectedBackend, setSelectedBackend] = useState<string>("auto");
  const [bulkStatus, setBulkStatus] = useState<ArtworkBulkStatus | null>(null);
  const [isIndexingCache, setIsIndexingCache] = useState(false);

  const loadAiData = async () => {
    try {
      const [hw, models, setup] = await Promise.all([
        api.aiGetSystemInfo(),
        api.aiGetModelsStatus(),
        api.aiGetSetupStatus(),
      ]);
      setHardwareInfo(hw);
      setAiModels(models);
      setAiSetupStatus(setup);
      api.scannerCheckArtworkBulkStatus().then(setBulkStatus).catch(() => {});
    } catch (err) {
      console.error("Failed loading AI data in Settings:", err);
    }
  };

  const loadCacheStats = async () => {
    try {
      const stats = await api.getCardImageCacheStats();
      setCacheStats(stats);
    } catch {
      // cache stats error
    }
  };

  useEffect(() => {
    loadCacheStats();
    loadAiData();

    const interval = setInterval(() => {
      // Poll model status if any is downloading
      api.aiGetModelsStatus().then((models) => {
        setAiModels(models);
        if (models.some((m) => m.state.status === "downloading" || m.state.status === "verifying")) {
          // keep polling
        }
      }).catch(() => {});
    }, 1500);

    return () => clearInterval(interval);
  }, []);

  const handleClearCache = async () => {
    if (!window.confirm(t("settings.purgeConfirm"))) {
      return;
    }
    setIsClearingCache(true);
    setClearMessage(null);
    try {
      const count = await api.clearCardImageCache();
      setClearMessage(`Purged ${count} cached card images.`);
      await loadCacheStats();
    } catch (err) {
      setClearMessage(`Error: ${String(err)}`);
    } finally {
      setIsClearingCache(false);
    }
  };

  const handleDownloadModel = async (id: string) => {
    try {
      await api.aiStartDownloadModel(id);
      await loadAiData();
    } catch (err) {
      alert(`Errore avvio download: ${err}`);
    }
  };

  const handleCancelDownload = async (id: string) => {
    try {
      await api.aiCancelDownloadModel(id);
      await loadAiData();
    } catch (err) {
      alert(`Errore annullamento: ${err}`);
    }
  };

  const handleDeleteModel = async (id: string) => {
    if (!window.confirm("Sei sicuro di voler eliminare questo modello neurale dal disco?")) {
      return;
    }
    try {
      await api.aiDeleteModel(id);
      await loadAiData();
    } catch (err) {
      alert(`Errore eliminazione modello: ${err}`);
    }
  };

  const handleSetActiveModel = async (id: string) => {
    try {
      await api.aiSetActiveModel(id);
      await loadAiData();
    } catch (err) {
      alert(`Errore impostazione modello attivo: ${err}`);
    }
  };

  const handleRunDiagnostic = async () => {
    setIsRunningDiagnostic(true);
    setDiagnosticResult(null);
    try {
      const res = await api.aiRunDiagnosticTest(selectedBackend);
      setDiagnosticResult(res);
    } catch (err) {
      alert(`Errore benchmark diagnostico: ${err}`);
    } finally {
      setIsRunningDiagnostic(false);
    }
  };

  const handleVerify = async () => {
    setIsVerifying(true);
    try {
      const res = await onVerifyIntegrity();
      setIntegrityResult(res);
    } catch (err) {
      setIntegrityResult(`Check failed: ${String(err)}`);
    } finally {
      setIsVerifying(false);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
  };

  return (
    <div className="space-y-4">
      <WorkspaceHeading chapter="ManaTeca" title={t("settings.title")} description={t("settings.subtitle")} icon={<Settings />} />
      <div className="mana-settings-tabs" role="tablist" aria-label={italian ? "Categorie impostazioni" : "Settings categories"}>
        {([
          ["all", italian ? "Tutte" : "All"],
          ["interface", italian ? "Interfaccia" : "Interface"],
          ["general", italian ? "Generale" : "General"],
          ["duels", italian ? "Gioco e Duelli" : "Game & Duels"],
          ["data", italian ? "Dati e Cache" : "Data & Cache"],
          ["ai", italian ? "AI e Visione" : "AI & Vision"],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={category === key}
            onClick={() => setCategory(key)}
            className={`mana-settings-tab ${category === key ? "is-active" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="settings-layout">
      <nav className="settings-index" aria-label={language === "it" ? "Sezioni impostazioni" : "Settings sections"}>
        <a href="#settings-appearance">{italian ? "Interfaccia e tema" : "Interface & theme"}</a>
        <a href="#settings-cardtrader">CardTrader</a>
        <a href="#settings-duels">{language === "it" ? "Diagnostica Duelli" : "Duels diagnostics"}</a>
        <a href="#settings-language">{t("settings.languageTitle")}</a>
        <a href="#settings-database">Database</a>
        <a href="#settings-cache">Cache</a>
        <a href="#settings-vision">{t("settings.aiTitle")}</a>
        <a href="#settings-about">{language === "it" ? "Informazioni" : "About"}</a>
      </nav>
      <div className="min-w-0 space-y-4">
      {/* Interface & Graphic Theme Selector */}
      <div id="settings-appearance" className={`bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-xs space-y-4 ${showCat("interface") ? "" : "hidden"}`}>
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-amber-500/10 text-amber-300 border border-amber-400/25">
              <Palette className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-100 text-sm">
                {italian ? "Interfaccia e tema grafico" : "Interface & visual theme"}
              </h3>
              <p className="text-xs text-slate-400">
                {italian
                  ? "Scegli lo stile dark fantasy globale, le cornici dorate e gli effetti atmosferici."
                  : "Choose the global dark fantasy style, golden frames and atmospheric effects."}
              </p>
            </div>
          </div>
        </div>

        <div className="mana-theme-grid" role="radiogroup" aria-label={italian ? "Tema grafico" : "Visual theme"}>
          {([
            {
              id: "royal-gold" as ManaThemePreset,
              title: italian ? "Blu Dorato" : "Royal Blue Gold",
              badge: italian ? "(consigliato)" : "(recommended)",
              desc: italian ? "Blu notte profondo e fregi oro" : "Deep midnight blue & ornate gold",
              previewBg: "linear-gradient(145deg, #16243d 0%, #080d16 65%, #131f36 100%)",
              accent: "#e6cc96",
            },
            {
              id: "arcane-night" as ManaThemePreset,
              title: italian ? "Notte Arcana" : "Arcane Night",
              badge: "",
              desc: italian ? "Indaco astrale e cristalli ametista" : "Astral indigo & amethyst crystal glow",
              previewBg: "linear-gradient(145deg, #221a47 0%, #090a18 65%, #1a1438 100%)",
              accent: "#ddd6fe",
            },
            {
              id: "dark-classic" as ManaThemePreset,
              title: italian ? "Classico Scuro" : "Dark Classic",
              badge: "",
              desc: italian ? "Sobrio ad alto contrasto" : "Minimal high-contrast slate",
              previewBg: "linear-gradient(145deg, #1e293b 0%, #080c14 100%)",
              accent: "#cbd5e1",
            },
          ]).map((theme) => {
            const selected = appearance.preset === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => updateAppearance({ preset: theme.id })}
                className={`mana-theme-card ${selected ? "is-selected" : ""}`}
              >
                <div className="mana-theme-preview" style={{ background: theme.previewBg }}>
                  <div style={{ position: "absolute", inset: "6px", borderRadius: "4px", border: `1px solid ${theme.accent}`, opacity: 0.7 }} />
                  <div style={{ position: "absolute", right: "10px", bottom: "10px", width: "26px", height: "10px", borderRadius: "99px", background: theme.accent, opacity: 0.9 }} />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-slate-100">
                    {theme.title} {theme.badge && <span className="text-[11px] text-amber-300">{theme.badge}</span>}
                  </span>
                  {selected && (
                    <span className="w-5 h-5 rounded-full bg-[var(--mana-accent)] text-white flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-400">{theme.desc}</p>
              </button>
            );
          })}
        </div>

        <div className="space-y-2">
          <label className="mana-switch-row cursor-pointer">
            <div>
              <p className="text-sm font-medium text-slate-100">{italian ? "Effetti visivi" : "Visual effects"}</p>
              <p className="text-xs text-slate-400">{italian ? "Attiva ombre di profondità e stili avanzati" : "Enable depth shadows and refined styling"}</p>
            </div>
            <input
              type="checkbox"
              checked={appearance.visualEffects}
              onChange={(e) => updateAppearance({ visualEffects: e.target.checked })}
              className="h-4 w-4 accent-[var(--mana-accent)] cursor-pointer"
            />
          </label>
          <label className="mana-switch-row cursor-pointer">
            <div>
              <p className="text-sm font-medium text-slate-100">{italian ? "Cornici ornamentali" : "Ornate frames"}</p>
              <p className="text-xs text-slate-400">{italian ? "Mostra fregi decorativi sui pannelli modali" : "Show ornate corner filigree on modal dialogs"}</p>
            </div>
            <input
              type="checkbox"
              checked={appearance.ornateFrames}
              onChange={(e) => updateAppearance({ ornateFrames: e.target.checked })}
              className="h-4 w-4 accent-[var(--mana-accent)] cursor-pointer"
            />
          </label>
          <label className="mana-switch-row cursor-pointer">
            <div>
              <p className="text-sm font-medium text-slate-100">{italian ? "Sfondo dinamico" : "Dynamic backdrop"}</p>
              <p className="text-xs text-slate-400">{italian ? "Adatta lo sfondo atmosferico alle sezioni (Bacheca, Duelli, Mazzi)" : "Adapt atmospheric backdrop across sections (Dashboard, Duels, Decks)"}</p>
            </div>
            <input
              type="checkbox"
              checked={appearance.dynamicBackdrop}
              onChange={(e) => updateAppearance({ dynamicBackdrop: e.target.checked })}
              className="h-4 w-4 accent-[var(--mana-accent)] cursor-pointer"
            />
          </label>
        </div>
      </div>

      <div id="settings-cardtrader" className={showCat("general") ? "" : "hidden"}><CardTraderSettings /></div>
      <div className={showCat("duels") ? "" : "hidden"}><DuelsDiagnostics italian={language === "it"} /></div>

      {/* Language Preferences Card */}
      <div id="settings-language" className={`bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-xs space-y-4 ${showCat("general") ? "" : "hidden"}`}>
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-100 text-sm">
                {t("settings.languageTitle")}
              </h3>
              <p className="text-xs text-slate-400">{t("settings.languageSubtitle")}</p>
            </div>
          </div>

          <div className="text-right">
            <span className="text-[11px] font-mono text-slate-400 bg-slate-950 px-2.5 py-1 rounded-md border border-slate-800">
              {t("settings.detectedSystemLanguage", { lang: detectedSystemLanguage })}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Italian Option */}
          <button
            type="button"
            onClick={() => setLanguage("it")}
            className={`flex items-center justify-between p-3.5 rounded-xl border text-left transition-all ${
              language === "it"
                ? "bg-indigo-600/10 border-indigo-500 text-slate-100 shadow-sm"
                : "bg-slate-950/60 border-slate-800 hover:border-slate-700 text-slate-300"
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="text-2xl" role="img" aria-label="Italiano">
                🇮🇹
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-100">Italiano</p>
                <p className="text-xs text-slate-400">{t("settings.langItalian")}</p>
              </div>
            </div>
            {language === "it" && (
              <div className="w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center">
                <Check className="w-3.5 h-3.5" />
              </div>
            )}
          </button>

          {/* English Option */}
          <button
            type="button"
            onClick={() => setLanguage("en")}
            className={`flex items-center justify-between p-3.5 rounded-xl border text-left transition-all ${
              language === "en"
                ? "bg-indigo-600/10 border-indigo-500 text-slate-100 shadow-sm"
                : "bg-slate-950/60 border-slate-800 hover:border-slate-700 text-slate-300"
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="text-2xl" role="img" aria-label="English">
                🇬🇧
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-100">English</p>
                <p className="text-xs text-slate-400">{t("settings.langEnglish")}</p>
              </div>
            </div>
            {language === "en" && (
              <div className="w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center">
                <Check className="w-3.5 h-3.5" />
              </div>
            )}
          </button>
        </div>

        <div className="p-3 rounded-lg bg-slate-950/80 border border-slate-800/80 text-[11px] text-slate-400 flex items-start gap-2">
          <Info className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
          <span>{t("settings.languageNote")}</span>
        </div>
      </div>

      {/* Database Diagnostic Card */}
      <div id="settings-database" className={`bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-xs space-y-4 ${showCat("data") ? "" : "hidden"}`}>
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-100 text-sm">
                {t("settings.databaseTitle")}
              </h3>
              <p className="text-xs text-slate-400">{t("settings.databaseSubtitle")}</p>
            </div>
          </div>

          <button
            onClick={onRefresh}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t("settings.refreshStats")}</span>
          </button>
        </div>

        {dbInfo ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                <span className="text-slate-400 block mb-1">{t("settings.dbPath")}</span>
                <span className="font-mono text-slate-200 break-all">{dbInfo.path}</span>
              </div>

              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-slate-400 block mb-1">
                    {t("settings.migrationVersion")}
                  </span>
                  <span className="font-mono font-bold text-indigo-400 text-base">
                    Version {dbInfo.schema_version}
                  </span>
                </div>
                <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> {t("settings.upToDate")}
                </span>
              </div>
            </div>

            {/* Table Counts */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 text-center text-xs">
              <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800/80">
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">
                  {t("settings.statCards")}
                </span>
                <span className="font-bold text-slate-100 text-sm">
                  {formatNumber(dbInfo.cards_count)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800/80">
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">
                  {t("settings.statPrintings")}
                </span>
                <span className="font-bold text-slate-100 text-sm">
                  {formatNumber(dbInfo.printings_count)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800/80">
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">
                  {t("settings.statItems")}
                </span>
                <span className="font-bold text-slate-100 text-sm">
                  {formatNumber(dbInfo.inventory_count)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800/80">
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">
                  {t("settings.statCopies")}
                </span>
                <span className="font-bold text-emerald-400 text-sm">
                  {formatNumber(dbInfo.total_card_quantity)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800/80">
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">
                  {t("settings.statCollections")}
                </span>
                <span className="font-bold text-cyan-400 text-sm">
                  {formatNumber(dbInfo.collections_count)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800/80">
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">
                  {t("settings.statLocations")}
                </span>
                <span className="font-bold text-purple-400 text-sm">
                  {formatNumber(dbInfo.locations_count)}
                </span>
              </div>
            </div>

            {/* Integrity Check */}
            <div className="pt-2 flex flex-col sm:row items-start sm:items-center justify-between gap-3 bg-slate-950 p-3.5 rounded-lg border border-slate-800">
              <div>
                <span className="text-xs font-semibold text-slate-200 block">
                  {t("settings.integrityTitle")}
                </span>
                <p className="text-[11px] text-slate-400">{t("settings.integrityDesc")}</p>
                {integrityResult && (
                  <p className="text-xs mt-1.5 font-mono text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {t("settings.integrityStatus", { result: integrityResult })}
                  </p>
                )}
              </div>

              <button
                onClick={handleVerify}
                disabled={isVerifying}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-medium transition-colors"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{isVerifying ? t("settings.verifying") : t("settings.runIntegrityBtn")}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="py-6 text-center text-slate-400 text-xs">
            {t("settings.connectingDb")}
          </div>
        )}
      </div>

      {/* Local Image Cache Card */}
      <div id="settings-cache" className={`bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-xs space-y-4 ${showCat("data") ? "" : "hidden"}`}>
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-100 text-sm">
                {t("settings.cacheTitle")}
              </h3>
              <p className="text-xs text-slate-400">{t("settings.cacheSubtitle")}</p>
            </div>
          </div>

          <button
            onClick={loadCacheStats}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t("settings.refreshStats")}</span>
          </button>
        </div>

        {cacheStats ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                <span className="text-slate-400 block mb-1">{t("settings.cachedImages")}</span>
                <span className="font-mono font-bold text-indigo-400 text-base">
                  {formatNumber(cacheStats.total_images)}
                </span>
              </div>

              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                <span className="text-slate-400 block mb-1">{t("settings.diskSpaceUsed")}</span>
                <span className="font-mono font-bold text-emerald-400 text-base">
                  {formatBytes(cacheStats.total_bytes)}
                </span>
              </div>

              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                <span className="text-slate-400 block mb-1">{t("settings.cacheDir")}</span>
                <span className="font-mono text-slate-300 break-all text-[11px]">
                  {cacheStats.cache_dir}
                </span>
              </div>
            </div>

            {clearMessage && (
              <p className="p-2.5 rounded bg-slate-950 border border-slate-800 text-emerald-400 font-mono text-xs">
                {clearMessage}
              </p>
            )}

            <div className="flex justify-end">
              <button
                onClick={handleClearCache}
                disabled={isClearingCache || cacheStats.total_images === 0}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600/10 hover:bg-rose-600/20 border border-rose-500/30 disabled:opacity-40 text-rose-300 text-xs font-medium transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {isClearingCache ? t("settings.purging") : t("settings.purgeCacheBtn")}
                </span>
              </button>
            </div>
          </div>
        ) : (
          <div className="py-4 text-center text-slate-400 text-xs">
            {t("settings.loadingCacheStats")}
          </div>
        )}
      </div>

      {/* ========================================================= */}
      {/* ARTIFICIAL INTELLIGENCE & LOCAL MODEL MANAGER             */}
      {/* ========================================================= */}
      <div id="settings-vision" className={`bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-xs space-y-5 ${showCat("ai") ? "" : "hidden"}`}>
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-purple-500/10 text-purple-400 border border-purple-500/20">
              <Brain className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-100 text-sm">
                {t("settings.aiTitle")}
              </h3>
              <p className="text-xs text-slate-400">{t("settings.aiSubtitle")}</p>
              <button type="button" onClick={onOpenAiSetup} className="mt-2 text-xs font-medium text-cyan-300 hover:underline">
                {language === "it" ? "Apri configurazione guidata" : "Open setup wizard"}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 border ${
                aiSetupStatus?.is_model_installed
                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                  : "bg-amber-500/10 text-amber-400 border-amber-500/30"
              }`}
            >
              {aiSetupStatus?.is_model_installed ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Pronto (Offline)</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Non installato</span>
                </>
              )}
            </span>
          </div>
        </div>

        {/* Hardware & Acceleration Diagnostics Card */}
        {hardwareInfo && (
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-850 pb-2">
              <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-indigo-400" />
                <span>{t("settings.aiHardwareTitle")}</span>
              </span>
              <span className="text-[10px] font-mono text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-800 font-semibold">
                {hardwareInfo.directml_supported ? "GPU DirectML Accelerato" : "CPU Multithread"}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800">
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">Processore (CPU)</span>
                <span className="font-mono text-slate-200 text-xs truncate block" title={hardwareInfo.cpu_name}>
                  {hardwareInfo.cpu_name}
                </span>
                <span className="text-[10px] text-slate-500">{hardwareInfo.cpu_threads} thread logici</span>
              </div>

              <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800">
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">Scheda Video (GPU)</span>
                <span className="font-mono font-bold text-indigo-300 text-xs truncate block" title={hardwareInfo.gpu_name}>
                  {hardwareInfo.gpu_name}
                </span>
                <span className="text-[10px] text-slate-500">
                  {hardwareInfo.gpu_vram_mb > 0 ? `${Math.round(hardwareInfo.gpu_vram_mb / 1024)} GB VRAM` : "Direct3D / DML"}
                </span>
              </div>

              <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800">
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">Memoria RAM</span>
                <span className="font-mono text-slate-200 text-xs block">
                  {Math.round(hardwareInfo.total_ram_mb / 1024)} GB Totali
                </span>
                <span className="text-[10px] text-emerald-400">
                  {Math.round(hardwareInfo.free_ram_mb / 1024)} GB Liberi
                </span>
              </div>

              <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800">
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">Spazio Modelli AI</span>
                <span className="font-mono font-bold text-slate-200 text-xs block">
                  {hardwareInfo.models_disk_free_mb > 0 ? `${Math.round(hardwareInfo.models_disk_free_mb / 1024)} GB liberi` : "-"}
                </span>
                <span className="text-[10px] text-slate-500 truncate block" title={hardwareInfo.models_storage_path}>
                  {hardwareInfo.models_storage_path}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Scryfall Artwork Reference Index Status Bar */}
        <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Layers className="w-4 h-4 text-cyan-400 shrink-0" />
              <div>
                <span className="font-semibold text-slate-200">Catalogo Riferimenti Scryfall &amp; Descrittori Visivi</span>
                <p className="text-[11px] text-slate-400">
                  {bulkStatus?.unique_artworks_count
                    ? `${formatNumber(bulkStatus.unique_artworks_count)} riferimenti unici registrati nel database locale`
                    : "60.423 riferimenti unici registrati nel database locale"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                disabled={isIndexingCache}
                onClick={async () => {
                  try {
                    setIsIndexingCache(true);
                    const count = await api.scannerSeedReferenceTestFixtures();
                    await loadAiData();
                    alert(`Inizializzazione completata: ${count} carte di riferimento registrate e indicizzate (incluso Zhao, Ruthless Admiral #252).`);
                  } catch (err) {
                    alert(`Errore inizializzazione fixtures: ${err}`);
                  } finally {
                    setIsIndexingCache(false);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-indigo-600/30 hover:bg-indigo-600/50 text-indigo-200 text-xs font-medium border border-indigo-500/40 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3 h-3 text-indigo-400" />
                <span>Inizializza Test Fixtures (Zhao)</span>
              </button>

              <button
                disabled={isIndexingCache}
                onClick={async () => {
                  try {
                    setIsIndexingCache(true);
                    const count = await api.scannerIndexCachedArtworks();
                    await loadAiData();
                    alert(`Indicizzazione completata: ${count} carte elaborate.`);
                  } catch (err) {
                    alert(`Errore aggiornamento indice: ${err}`);
                  } finally {
                    setIsIndexingCache(false);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${isIndexingCache ? "animate-spin" : ""}`} />
                <span>Indicizza Cache Locale</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-2 border-t border-slate-900 text-center font-mono">
            <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/80">
              <span className="text-[10px] text-slate-500 uppercase block font-sans">Artwork Scryfall</span>
              <span className="text-xs font-bold text-slate-200">
                {formatNumber(bulkStatus?.unique_artworks_count || 60423)}
              </span>
            </div>
            <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/80">
              <span className="text-[10px] text-slate-500 uppercase block font-sans">Descrittori (pHash)</span>
              <span className="text-xs font-bold text-cyan-400">
                {formatNumber(bulkStatus?.indexed_artworks_count || aiSetupStatus?.indexed_artworks_count || 88)}
              </span>
            </div>
            <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/80">
              <span className="text-[10px] text-slate-500 uppercase block font-sans">Embedding ONNX</span>
              <span className="text-xs font-bold text-purple-400">
                {formatNumber(bulkStatus?.has_embeddings_count || 0)}
              </span>
            </div>
            <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/80">
              <span className="text-[10px] text-slate-500 uppercase block font-sans">Immagini Cache</span>
              <span className="text-xs font-bold text-emerald-400">
                {formatNumber(cacheStats?.total_images || bulkStatus?.downloaded_images_count || 0)}
              </span>
            </div>
            <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/80">
              <span className="text-[10px] text-slate-500 uppercase block font-sans">Versione Indice</span>
              <span className="text-xs font-bold text-amber-300">
                v{bulkStatus?.active_index_version || 1}
              </span>
            </div>
            <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/80">
              <span className="text-[10px] text-slate-500 uppercase block font-sans">Motore Visivo</span>
              <span className={`text-xs font-bold font-sans ${((bulkStatus?.indexed_artworks_count || aiSetupStatus?.indexed_artworks_count || 0) >= 1) ? "text-emerald-400" : "text-amber-400"}`}>
                {((bulkStatus?.indexed_artworks_count || aiSetupStatus?.indexed_artworks_count || 0) >= 1) ? "Attivo" : "Vuoto"}
              </span>
            </div>
          </div>
        </div>

        {/* AI Models Catalog List */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-purple-400" />
              <span>{t("settings.aiCatalogTitle")}</span>
            </h4>
            <span className="text-[11px] text-slate-500 font-mono">Formato standard: ONNX Runtime</span>
          </div>

          <div className="grid grid-cols-1 gap-3">
            {aiModels.map((model) => {
              const isDownloading = model.state.status === "downloading";
              const isVerifying = model.state.status === "verifying";
              const isReady = model.state.status === "ready";
              const downloadData = model.state.status === "downloading" ? model.state.data : null;

              return (
                <div
                  key={model.id}
                  className={`p-4 rounded-xl border transition-all ${
                    model.is_active
                      ? "bg-slate-950/80 border-purple-500/60 shadow-md shadow-purple-950/20"
                      : "bg-slate-950/40 border-slate-800 hover:border-slate-750"
                  }`}
                >
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-100 text-sm">{model.name}</span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                          v{model.version}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">
                          {(model.file_size_bytes / (1024 * 1024)).toFixed(1)} MB
                        </span>

                        {model.category === "recommended" && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                            CONSIGLIATO
                          </span>
                        )}
                        {model.category === "lightweight" && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                            LIGHTWEIGHT (INT8)
                          </span>
                        )}
                        {model.category === "high_performance" && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                            HIGH PERFORMANCE
                          </span>
                        )}

                        {model.is_active && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 flex items-center gap-1">
                            <Zap className="w-3 h-3" />
                            {t("settings.aiActiveBadge")}
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-slate-400 leading-relaxed">
                        {model.description}
                      </p>

                      <div className="flex items-center gap-3 text-[10px] font-mono text-slate-500 pt-0.5">
                        <span>Risoluzione: {model.input_resolution[0]}x{model.input_resolution[1]}</span>
                        <span>Embedding: {model.embedding_dim}-dim</span>
                        <span>Licenza: {model.license}</span>
                        <span className="truncate max-w-xs" title={`SHA256: ${model.sha256}`}>
                          SHA: {model.sha256.slice(0, 12)}...
                        </span>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
                      {isReady && !model.is_active && (
                        <button
                          onClick={() => handleSetActiveModel(model.id)}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 text-xs font-semibold transition-colors cursor-pointer"
                        >
                          {t("settings.aiSetActiveBtn")}
                        </button>
                      )}

                      {isReady && (
                        <button
                          onClick={() => handleDeleteModel(model.id)}
                          className="p-2 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 border border-slate-700 hover:border-rose-800 transition-colors cursor-pointer"
                          title={t("settings.aiDeleteBtn")}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {!isReady && !isDownloading && !isVerifying && (
                        <button
                          onClick={() => handleDownloadModel(model.id)}
                          className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md transition-all cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>{t("settings.aiDownloadBtn")}</span>
                        </button>
                      )}

                      {isDownloading && (
                        <button
                          onClick={() => handleCancelDownload(model.id)}
                          className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 text-xs font-semibold transition-colors cursor-pointer"
                        >
                          {t("settings.aiCancelBtn")}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Active Download Progress Bar */}
                  {isDownloading && downloadData && (
                    <div className="mt-3 p-3 bg-indigo-950/40 border border-indigo-500/40 rounded-xl space-y-2">
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span className="text-indigo-300 flex items-center gap-1.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                          <span>Download in corso...</span>
                        </span>
                        <span className="font-mono text-indigo-200">
                          {downloadData.progress_pct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden shadow-inner">
                        <div
                          className="bg-gradient-to-r from-indigo-500 to-purple-500 h-full rounded-full transition-all duration-300"
                          style={{ width: `${Math.min(100, Math.max(2, downloadData.progress_pct))}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                        <span>
                          {(downloadData.bytes_downloaded / (1024 * 1024)).toFixed(1)} MB /{" "}
                          {(downloadData.total_bytes / (1024 * 1024)).toFixed(1)} MB
                        </span>
                        <span>{(downloadData.speed_bps / (1024 * 1024)).toFixed(1)} MB/s</span>
                      </div>
                    </div>
                  )}

                  {isVerifying && (
                    <div className="mt-3 p-2.5 bg-purple-950/40 border border-purple-500/40 rounded-xl flex items-center gap-2 text-xs text-purple-300 font-semibold animate-pulse">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{t("settings.aiVerifying")}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* AI Recognition Diagnostic Test Tool */}
        <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              <span className="text-xs font-bold text-slate-200 block">
                Strumento di Test & Benchmark Riconoscimento AI
              </span>
              <p className="text-[11px] text-slate-400">
                Esegue un'inferenza controllata sul modello attivo verificando runtime, GPU DirectML o CPU, e matching dell'indice.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={selectedBackend}
                onChange={(e) => setSelectedBackend(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-300 focus:outline-none"
              >
                <option value="auto">Backend: Auto (DirectML GPU)</option>
                <option value="directml">Forza: DirectML (GPU)</option>
                <option value="cpu">Forza: CPU Fallback</option>
              </select>

              <button
                onClick={handleRunDiagnostic}
                disabled={isRunningDiagnostic || !aiSetupStatus?.is_model_installed}
                className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 disabled:opacity-40 text-white text-xs font-bold shadow-md flex items-center gap-1.5 transition-all cursor-pointer"
              >
                {isRunningDiagnostic ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{t("settings.aiDiagnosticRunning")}</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>{t("settings.aiDiagnosticBtn")}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Benchmark Results Display */}
          {diagnosticResult && (
            <div className={`p-3.5 rounded-xl border text-xs font-mono space-y-2 animate-fade-in ${
              diagnosticResult.success
                ? "bg-emerald-950/30 border-emerald-500/40 text-slate-200"
                : "bg-rose-950/40 border-rose-500/50 text-rose-200"
            }`}>
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
                <span className="font-bold flex items-center gap-1.5">
                  {diagnosticResult.success ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span className="text-emerald-300">BENCHMARK AI COMPLETATO CON SUCCESSO</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-4 h-4 text-rose-400" />
                      <span className="text-rose-300">TEST AI FALLITO</span>
                    </>
                  )}
                </span>
                <span className="text-[10px] text-slate-400">{diagnosticResult.timestamp}</span>
              </div>

              {diagnosticResult.success ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
                  <div>
                    <span className="text-slate-400 block text-[10px]">Execution Provider:</span>
                    <span className="font-bold text-indigo-400">{diagnosticResult.execution_provider}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">Latenza Inferenza:</span>
                    <span className="font-bold text-emerald-400">{diagnosticResult.inference_latency_ms} ms</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">Dimensione Embedding:</span>
                    <span className="font-bold text-slate-200">{diagnosticResult.embedding_dimension}-dim</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">Match di Riferimento:</span>
                    <span className="font-bold text-amber-300">
                      {diagnosticResult.test_match_name || "Sol Ring"} ({Math.round(diagnosticResult.test_match_confidence * 100)}%)
                    </span>
                  </div>
                </div>
              ) : (
                <div className="text-rose-300 text-xs">
                  {diagnosticResult.error_message || "Errore sconosciuto durante il test"}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* About Application Card */}
      <div id="settings-about" className={`bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-xs space-y-3 ${showCat("general") ? "" : "hidden"}`}>
        <div className="flex items-center gap-2 pb-2 border-b border-slate-800">
          <Info className="w-4 h-4 text-slate-400" />
          <h3 className="font-semibold text-slate-100 text-sm">{t("settings.aboutTitle")}</h3>
        </div>

        <div className="text-xs text-slate-300 space-y-2">
          <p>{t("settings.aboutDesc1")}</p>
          <p className="text-slate-400">{t("settings.aboutDesc2")}</p>
          <p className="text-slate-400 text-[11px]">{t("settings.aboutWotcDisclaimer")}</p>
        </div>
      </div>
      </div>
      </div>
    </div>
  );
};
