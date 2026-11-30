import { invoke } from "@tauri-apps/api/core";
import type {
  AvailabilitySnapshot,
  CatalogCard,
  ForgeProfile,
  ForgeProfileRules,
  GrimorioRequest,
  GrimorioResponse,
  SynergyBookmark,
  SynergyResult,
} from "../types/labs";
import type {
  ForgeCommanderSuggestRequest,
  ForgeCommanderSuggestion,
  ForgeEvaluateRequest,
  ForgeGenerateRequest,
  ForgeGenerateResponse,
  ForgeProposal,
} from "../types/forge";
import type {
  CatalogPrintingOption,
  ScenarioAnalysisRequest,
  ScenarioInteractionReport,
  ScenarioLibrarySummary,
  ScenarioRecord,
  ScenarioV1,
  ScenarioValidationReport,
  SimulationCapabilityReport,
} from "../types/scenario";

export const labsApi = {
  availabilitySnapshot: (excludeDeckId?: string | null) =>
    invoke<AvailabilitySnapshot>("labs_availability_snapshot", {
      excludeDeckId: excludeDeckId ?? null,
    }),

  searchCatalog: (query: string, colorIdentityMax?: string[] | null, limit = 20) =>
    invoke<CatalogCard[]>("labs_search_catalog", {
      query,
      colorIdentityMax: colorIdentityMax ?? null,
      limit,
    }),

  listProfiles: () => invoke<ForgeProfile[]>("labs_list_profiles"),

  saveProfile: (input: {
    id?: string | null;
    name: string;
    bracket: number;
    isHouseRule: boolean;
    rules: ForgeProfileRules;
  }) => invoke<ForgeProfile>("labs_save_profile", input),

  analyzeGrimorio: (request: GrimorioRequest) =>
    invoke<GrimorioResponse>("labs_grimorio_analyze", { request }),

  listBookmarks: () => invoke<SynergyBookmark[]>("labs_list_synergy_bookmarks"),

  saveBookmark: (result: SynergyResult, notes?: string | null, id?: string | null) =>
    invoke<SynergyBookmark>("labs_save_synergy_bookmark", {
      request: {
        id: id ?? null,
        result,
        notes: notes ?? null,
      },
    }),

  deleteBookmark: (id: string) =>
    invoke<void>("labs_delete_synergy_bookmark", { id }),

  suggestCommanders: (request: ForgeCommanderSuggestRequest) =>
    invoke<ForgeCommanderSuggestion[]>("labs_forge_suggest_commanders", { request }),

  forgeGenerate: (request: ForgeGenerateRequest) =>
    invoke<ForgeGenerateResponse>("labs_forge_generate", { request }),

  forgeCancel: () => invoke<void>("labs_forge_cancel"),

  forgeEvaluate: (request: ForgeEvaluateRequest) =>
    invoke<ForgeProposal>("labs_forge_evaluate", { request }),

  listCardPrintingsOffline: (
    cardName: string,
    oracleId?: string | null,
    limit = 20,
  ) =>
    invoke<CatalogPrintingOption[]>("labs_list_card_printings_offline", {
      oracleId: oracleId ?? null,
      cardName,
      limit,
    }),

  scenarioPresets: () => invoke<ScenarioV1[]>("labs_scenario_presets"),

  scenarioList: () => invoke<ScenarioLibrarySummary[]>("labs_scenario_list"),

  scenarioLoad: (id: string) => invoke<ScenarioRecord>("labs_scenario_load", { id }),

  scenarioSave: (scenario: ScenarioV1) =>
    invoke<ScenarioRecord>("labs_scenario_save", { scenario }),

  scenarioDelete: (id: string) => invoke<void>("labs_scenario_delete", { id }),

  scenarioValidate: (scenario: ScenarioV1) =>
    invoke<ScenarioValidationReport>("labs_scenario_validate", { scenario }),

  scenarioExportJson: (scenario: ScenarioV1) =>
    invoke<string>("labs_scenario_export_json", { scenario }),

  scenarioImportJson: (rawJson: string) =>
    invoke<[ScenarioV1, ScenarioValidationReport]>("labs_scenario_import_json", {
      rawJson,
    }),

  scenarioAnalyzeInteractions: (request: ScenarioAnalysisRequest) =>
    invoke<ScenarioInteractionReport>("labs_scenario_analyze_interactions", {
      request,
    }),

  scenarioInspectM5Readiness: (scenario: ScenarioV1) =>
    invoke<SimulationCapabilityReport>("labs_scenario_inspect_m5_readiness", {
      scenario,
    }),
};
