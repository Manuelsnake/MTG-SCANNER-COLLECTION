import React, { useState, useEffect } from "react";
import {
  Brain,
  Cpu,
  HardDrive,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Sparkles,
  Settings2,
  ShieldCheck,
  X,
} from "lucide-react";
import { api } from "../services/api";
import { useI18n } from "../i18n";
import type { AiModel, AiSetupStatus, ArtworkBulkStatus } from "../types";

interface AiSetupWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSetupComplete: () => void;
}

export const AiSetupWizardModal: React.FC<AiSetupWizardModalProps> = ({
  isOpen,
  onClose,
  onSetupComplete,
}) => {
  const { t, formatNumber } = useI18n();

  const [setupStatus, setSetupStatus] = useState<AiSetupStatus | null>(null);
  const [bulkStatus, setBulkStatus] = useState<ArtworkBulkStatus | null>(null);
  const [models, setModels] = useState<AiModel[]>([]);
  const [selectedModelId, setSelectedModelId] = useState<string>("manateca-art-embedder-v1");
  const [isAdvanced, setIsAdvanced] = useState<boolean>(false);
  const [isDownloading, setIsDownloading] = useState<boolean>(false);
  const [isSeeding, setIsSeeding] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadStatus = async () => {
    try {
      const [status, modelsList, bulk] = await Promise.all([
        api.aiGetSetupStatus(),
        api.aiGetModelsStatus(),
        api.scannerCheckArtworkBulkStatus().catch(() => null),
      ]);
      setSetupStatus(status);
      setModels(modelsList);
      if (bulk) setBulkStatus(bulk);

      // Check if any model is currently downloading
      const downloadingModel = modelsList.find((m) => m.state.status === "downloading" || m.state.status === "verifying" || m.state.status === "installing");
      if (downloadingModel) {
        setIsDownloading(true);
        setSelectedModelId(downloadingModel.id);
      } else if (status.is_model_installed) {
        setIsDownloading(false);
      }
    } catch (err) {
      console.error("Failed loading AI setup status:", err);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadStatus();
      const interval = setInterval(loadStatus, 1500);
      return () => clearInterval(interval);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleStartDownload = async (modelIdToUse?: string) => {
    const id = modelIdToUse || selectedModelId;
    setErrorMsg(null);
    setIsDownloading(true);
    try {
      await api.aiStartDownloadModel(id);
      await loadStatus();
    } catch (err: any) {
      setErrorMsg(String(err));
      setIsDownloading(false);
    }
  };

  const handleSkip = async () => {
    try {
      await api.aiDismissSetup();
    } catch (err) {
      console.error("Failed dismissing AI setup:", err);
    }
    onClose();
  };

  const activeDownloadingModel = models.find((m) => m.id === selectedModelId);
  const downloadState = activeDownloadingModel?.state;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-fade-in">
      <div className="relative w-full max-w-2xl bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="p-6 bg-gradient-to-r from-slate-900 via-indigo-950/40 to-slate-900 border-b border-slate-800 flex items-start justify-between">
          <div className="flex items-center gap-3.5">
            <div className="p-3 bg-gradient-to-br from-indigo-500 to-purple-600 text-white rounded-xl shadow-lg shadow-indigo-500/20">
              <Brain className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <span>{t("aiSetup.wizardTitle")}</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                  OFFLINE 100%
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">{t("aiSetup.wizardSubtitle")}</p>
            </div>
          </div>

          <button
            onClick={handleSkip}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            title="Chiudi / Salta"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1 text-slate-200 text-xs">
          <p className="text-slate-300 text-xs leading-relaxed">
            {t("aiSetup.wizardDesc")}
          </p>

          {/* 5-Resource Status Grid */}
          <div className="space-y-2">
            <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider block">
              Stato Risorse Locali (5 Componenti Indipendenti):
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* Resource 1: AI Model */}
              <div className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                setupStatus?.is_model_installed
                  ? "bg-emerald-950/30 border-emerald-500/40"
                  : "bg-slate-950/60 border-slate-800"
              }`}>
                <div className={`p-1.5 rounded-lg mt-0.5 ${
                  setupStatus?.is_model_installed
                    ? "bg-emerald-500/20 text-emerald-400"
                    : "bg-amber-500/10 text-amber-400"
                }`}>
                  {setupStatus?.is_model_installed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-slate-100 text-xs block">
                    1. Modello Neurale ONNX
                  </span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">
                    {setupStatus?.is_model_installed
                      ? `Pronto (${setupStatus.active_model_id})`
                      : "Non installato (MobileNetV4)"}
                  </span>
                </div>
              </div>

              {/* Resource 2: All Cards Bulk */}
              <div className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                (bulkStatus?.total_card_records || 0) > 0
                  ? "bg-emerald-950/30 border-emerald-500/40"
                  : "bg-slate-950/60 border-slate-800"
              }`}>
                <div className={`p-1.5 rounded-lg mt-0.5 ${
                  (bulkStatus?.total_card_records || 0) > 0
                    ? "bg-emerald-500/20 text-emerald-400"
                    : "bg-slate-800 text-slate-400"
                }`}>
                  {(bulkStatus?.total_card_records || 0) > 0 ? <CheckCircle2 className="w-3.5 h-3.5" /> : <HardDrive className="w-3.5 h-3.5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-slate-100 text-xs block">
                    2. Catalogo Stampe (all_cards)
                  </span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">
                    {(bulkStatus?.total_card_records || 0) > 0
                      ? `${formatNumber(bulkStatus?.total_card_records || 0)} stampe registrate`
                      : "Non scaricato (richiesto per prezzi & edizioni)"}
                  </span>
                </div>
              </div>

              {/* Resource 3: Unique Artwork Bulk */}
              <div className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                (bulkStatus?.unique_artworks_count || 0) > 0
                  ? "bg-emerald-950/30 border-emerald-500/40"
                  : "bg-slate-950/60 border-slate-800"
              }`}>
                <div className={`p-1.5 rounded-lg mt-0.5 ${
                  (bulkStatus?.unique_artworks_count || 0) > 0
                    ? "bg-emerald-500/20 text-emerald-400"
                    : "bg-amber-500/10 text-amber-400"
                }`}>
                  {(bulkStatus?.unique_artworks_count || 0) > 0 ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-slate-100 text-xs block">
                    3. Catalogo Artwork (unique_artwork)
                  </span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">
                    {(bulkStatus?.unique_artworks_count || 0) > 0
                      ? `${formatNumber(bulkStatus?.unique_artworks_count || 0)} opere uniche MTG`
                      : "Non importato"}
                  </span>
                </div>
              </div>

              {/* Resource 4: Image Cache */}
              <div className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                (bulkStatus?.downloaded_images_count || 0) > 0
                  ? "bg-emerald-950/30 border-emerald-500/40"
                  : "bg-slate-950/60 border-slate-800"
              }`}>
                <div className={`p-1.5 rounded-lg mt-0.5 ${
                  (bulkStatus?.downloaded_images_count || 0) > 0
                    ? "bg-emerald-500/20 text-emerald-400"
                    : "bg-slate-800 text-slate-400"
                }`}>
                  {(bulkStatus?.downloaded_images_count || 0) > 0 ? <CheckCircle2 className="w-3.5 h-3.5" /> : <HardDrive className="w-3.5 h-3.5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-slate-100 text-xs block">
                    4. Cache Immagini Riferimento
                  </span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">
                    {formatNumber(bulkStatus?.downloaded_images_count || 0)} immagini locali scaricate
                  </span>
                </div>
              </div>

              {/* Resource 5: Descriptors & Embeddings Index */}
              <div className={`p-3 rounded-xl border flex items-start gap-2.5 sm:col-span-2 ${
                (bulkStatus?.indexed_artworks_count || setupStatus?.indexed_artworks_count || 0) > 0
                  ? "bg-emerald-950/30 border-emerald-500/40"
                  : "bg-slate-950/60 border-slate-800"
              }`}>
                <div className={`p-1.5 rounded-lg mt-0.5 ${
                  (bulkStatus?.indexed_artworks_count || setupStatus?.indexed_artworks_count || 0) > 0
                    ? "bg-emerald-500/20 text-emerald-400"
                    : "bg-amber-500/10 text-amber-400"
                }`}>
                  {(bulkStatus?.indexed_artworks_count || setupStatus?.indexed_artworks_count || 0) > 0 ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                </div>
                <div className="min-w-0 flex-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-100 text-xs block">
                      5. Indice Descrittori Visivi & Embedding (Due Stadi)
                    </span>
                    <span className="text-[10px] text-slate-400 block mt-0.5">
                      {formatNumber(bulkStatus?.indexed_artworks_count || setupStatus?.indexed_artworks_count || 0)} artwork indicizzati con pHash / dHash
                      {bulkStatus?.has_embeddings_count ? ` e ${formatNumber(bulkStatus.has_embeddings_count)} embedding neurali` : ""}
                    </span>
                  </div>
                  <button
                    disabled={isSeeding}
                    onClick={async () => {
                      setIsSeeding(true);
                      try {
                        const count = await api.scannerSeedReferenceTestFixtures();
                        await loadStatus();
                        alert(`Inizializzazione completata: ${count} carte di test registrate e indicizzate (incluso Zhao, Ruthless Admiral #252).`);
                      } catch (err) {
                        alert(`Errore inizializzazione test: ${err}`);
                      } finally {
                        setIsSeeding(false);
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-indigo-600/30 hover:bg-indigo-600/50 text-indigo-200 border border-indigo-500/40 text-[11px] font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    <Sparkles className="w-3 h-3 text-indigo-400" />
                    <span>{isSeeding ? "Inizializzazione..." : "Inizializza Test Fixtures (Zhao)"}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Hardware Detection Banner */}
          {setupStatus?.hardware && (
            <div className="p-3.5 rounded-xl bg-slate-950/80 border border-indigo-500/30 flex items-center justify-between gap-3 text-[11px]">
              <div className="flex items-center gap-2.5">
                <Cpu className="w-4 h-4 text-indigo-400 shrink-0" />
                <div>
                  <span className="text-slate-400">Acceleratore rilevato: </span>
                  <span className="font-bold text-slate-100">
                    {setupStatus.hardware.gpu_name} ({setupStatus.hardware.recommended_backend})
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-slate-400 font-mono text-[10px] shrink-0">
                <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
                <span>Spazio: {Math.round(setupStatus.hardware.models_disk_free_mb / 1024)} GB liberi</span>
              </div>
            </div>
          )}

          {/* Active Download Progress Bar */}
          {isDownloading && downloadState && downloadState.status === "downloading" && (
            <div className="p-4 rounded-xl bg-indigo-950/40 border border-indigo-500/40 space-y-2.5 animate-fade-in">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-indigo-300 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                  Download modello in corso ({selectedModelId})...
                </span>
                <span className="font-mono text-indigo-200">
                  {downloadState.data.progress_pct.toFixed(1)}%
                </span>
              </div>

              {/* Progress track */}
              <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden shadow-inner">
                <div
                  className="bg-gradient-to-r from-indigo-500 to-purple-500 h-full rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(2, downloadState.data.progress_pct))}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                <span>
                  {(downloadState.data.bytes_downloaded / (1024 * 1024)).toFixed(1)} MB /{" "}
                  {(downloadState.data.total_bytes / (1024 * 1024)).toFixed(1)} MB
                </span>
                <span>
                  Velocità: {(downloadState.data.speed_bps / (1024 * 1024)).toFixed(1)} MB/s
                </span>
              </div>
            </div>
          )}

          {/* Download Verifying State */}
          {isDownloading && downloadState && downloadState.status === "verifying" && (
            <div className="p-3.5 rounded-xl bg-purple-950/40 border border-purple-500/40 flex items-center gap-2 text-xs text-purple-300 font-semibold animate-pulse">
              <ShieldCheck className="w-4 h-4" />
              <span>Verifica integrità crittografica SHA-256 e installazione atomica in corso...</span>
            </div>
          )}

          {/* Model Installed Success */}
          {setupStatus?.is_model_installed && !isDownloading && (
            <div className="p-3.5 rounded-xl bg-emerald-950/50 border border-emerald-500/50 flex items-center justify-between text-xs text-emerald-300 font-semibold animate-fade-in">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span>Modello AI installato e pronto per la scansione!</span>
              </div>
              <button
                onClick={() => {
                  onSetupComplete();
                  onClose();
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md cursor-pointer"
              >
                Inizia a Scansionare
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-500/50 text-rose-300 text-xs">
              {errorMsg}
            </div>
          )}

          {/* Advanced Model Selection Drawer */}
          {isAdvanced && (
            <div className="space-y-2.5 pt-2 border-t border-slate-800">
              <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider block">
                Seleziona il modello da scaricare:
              </span>
              <div className="space-y-2">
                {models.map((m) => (
                  <div
                    key={m.id}
                    onClick={() => setSelectedModelId(m.id)}
                    className={`p-3 rounded-xl border text-left cursor-pointer transition-all flex items-center justify-between ${
                      selectedModelId === m.id
                        ? "bg-indigo-950/60 border-indigo-500 shadow-md"
                        : "bg-slate-950/40 border-slate-800 hover:border-slate-700"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-100 text-xs">{m.name}</span>
                        <span className="text-[10px] font-mono text-slate-400">
                          ({(m.file_size_bytes / (1024 * 1024)).toFixed(1)} MB)
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 line-clamp-1 mt-0.5">{m.description}</p>
                    </div>
                    {selectedModelId === m.id && (
                      <CheckCircle2 className="w-4 h-4 text-indigo-400 shrink-0" />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-5 bg-slate-950 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
          <button
            onClick={() => setIsAdvanced(!isAdvanced)}
            className="text-xs text-slate-400 hover:text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>{isAdvanced ? "Mostra semplice" : t("aiSetup.advancedBtn")}</span>
          </button>

          <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
            <button
              onClick={handleSkip}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
            >
              {t("aiSetup.skipBtn")}
            </button>

            {!setupStatus?.is_model_installed && (
              <button
                onClick={() => handleStartDownload("manateca-art-embedder-v1")}
                disabled={isDownloading}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-purple-600 hover:from-indigo-500 hover:to-purple-500 disabled:opacity-50 text-white text-xs font-bold shadow-lg shadow-indigo-600/30 flex items-center gap-2 transition-all cursor-pointer"
              >
                {isDownloading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Download in corso...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>{t("aiSetup.recommendedBtn")}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
