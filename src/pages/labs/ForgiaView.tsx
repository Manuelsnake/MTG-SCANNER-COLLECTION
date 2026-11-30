import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bookmark,
  CheckCircle2,
  Compass,
  Coins,
  GitCompare,
  Hammer,
  Layers,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import { api } from "../../services/api";
import { collectionTools } from "../../services/collectionTools";
import { labsApi } from "../../services/labs";
import type { ScryfallSearchResult, WishlistList } from "../../types";
import type { DeckEntry } from "../deckList";
import type { CatalogCard, ForgeProfile, ForgeProfileRules } from "../../types/labs";
import type {
  DeckCheckInputCard,
  ForgeAvailabilityPolicy,
  ForgeBuildMode,
  ForgeCardEntry,
  ForgeCommanderSuggestion,
  ForgeGenerateResponse,
  ForgeProposal,
} from "../../types/forge";
import { ForgeProposalCards, forgeCardIdentityKey } from "./ForgeProposalCards";

interface ForgiaViewProps {
  profiles: ForgeProfile[];
  onProfilesUpdated: (next: ForgeProfile[]) => void;
  onAnalyzeInGrimorio: (commanders: string[], cardNames: string[]) => void;
  onNavigateToDecks: (deckId?: string) => void;
  onNavigateToWishlist: () => void;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const WUBRG = ["W", "U", "B", "R", "G"] as const;

const STRATEGY_OPTIONS: { id: string; label: string }[] = [
  { id: "auto", label: "Automatica (guidata dal comandante)" },
  { id: "ramp", label: "Ramp & Big Mana" },
  { id: "landfall", label: "Landfall & Terre" },
  { id: "tokens", label: "Pedine & Sciame" },
  { id: "aristocrats", label: "Aristocrats & Sacrificio" },
  { id: "counters", label: "Segnalini +1/+1" },
  { id: "spellslinger", label: "Istantanei & Stregonerie" },
  { id: "artifacts", label: "Artefatti" },
  { id: "enchantments", label: "Incantesimi" },
  { id: "graveyard", label: "Cimitero & Rianimazione" },
  { id: "blink", label: "Blink & ETB" },
  { id: "lifegain", label: "Guadagno Punti Vita" },
  { id: "combat", label: "Combattimento & Aggro" },
  { id: "tribal", label: "Sinergia Tribale" },
  { id: "value", label: "Midrange & Valore" },
];

const POLICY_OPTIONS: {
  id: ForgeAvailabilityPolicy;
  label: string;
  desc: string;
}[] = [
  {
    id: "physically_free_only",
    label: "Solo copie fisicamente libere",
    desc: "Esclude carte attualmente prestate o assegnate fisicamente ad altri mazzi.",
  },
  {
    id: "owned_include_loaned",
    label: "Possedute (incluse prestate)",
    desc: "Considera tutte le copie fisiche di tua proprietà, segnalando quelle in prestito.",
  },
  {
    id: "owned_avoid_other_decks",
    label: "Libere ed esterne ad altri mazzi",
    desc: "Esclude sia le copie prestate/assegnate sia quelle già usate in altri mazzi salvati.",
  },
];

const WIZARD_STEPS: { num: number; label: string }[] = [
  { num: 1, label: "Bracket" },
  { num: 2, label: "Disponibilità & Budget" },
  { num: 3, label: "Comandante" },
  { num: 4, label: "Strategia" },
  { num: 5, label: "Proposte" },
  { num: 6, label: "Confronto" },
  { num: 7, label: "Modifica" },
  { num: 8, label: "Validazione" },
  { num: 9, label: "Salva" },
];

function formatEurCents(cents: number): string {
  return `${(cents / 100).toFixed(2).replace(".", ",")} €`;
}

export function ForgiaView({
  profiles,
  onProfilesUpdated,
  onAnalyzeInGrimorio,
  onNavigateToDecks,
  onNavigateToWishlist,
}: ForgiaViewProps) {
  // Wizard step (1..9)
  const [step, setStep] = useState<number>(1);

  // Step 1: Rule Profile / Bracket + House Rule Editor
  const [selectedProfileId, setSelectedProfileId] = useState<string>("house-group-b3");
  const [editingProfile, setEditingProfile] = useState<boolean>(false);
  const [editProfId, setEditProfId] = useState<string | null>(null);
  const [editProfName, setEditProfName] = useState<string>("");
  const [editProfBracket, setEditProfBracket] = useState<number>(3);
  const [editProfIsHouse, setEditProfIsHouse] = useState<boolean>(true);
  const [editProfRules, setEditProfRules] = useState<ForgeProfileRules>({
    maxGameChangers: 3,
    allowMassLandDestruction: false,
    allowExtraTurnChains: false,
    allowEarlyTwoCardInfinite: false,
    allowInfiniteCombos: true,
    allowOppressiveLocks: false,
    minExpectedWinTurn: 6,
    onlyCommonsUncommons: false,
    onlyBasicLandsWithExceptions: [],
    notes: "",
  });
  const [editExceptionsInput, setEditExceptionsInput] = useState<string>("");
  const [savingProfile, setSavingProfile] = useState<boolean>(false);

  // Step 2: Availability Policy (A/B/C), EUR Budget & Basic Land policy
  const [mode, setMode] = useState<ForgeBuildMode>("owned_only");
  const [availabilityPolicy, setAvailabilityPolicy] =
    useState<ForgeAvailabilityPolicy>("physically_free_only");
  const [budgetPreset, setBudgetPreset] = useState<"0" | "25" | "50" | "100" | "custom" | "unlimited">("0");
  const [customBudgetEur, setCustomBudgetEur] = useState<string>("50");
  const [maxSingleCardEur, setMaxSingleCardEur] = useState<string>("");
  const [autoCompleteBasicLands, setAutoCompleteBasicLands] = useState<boolean>(true);
  const [allowUnpricedMissing, setAllowUnpricedMissing] = useState<boolean>(false);

  // Step 3: Owned Commander suggester & search
  const [primaryCommander, setPrimaryCommander] = useState<string>("");
  const [partnerCommander, setPartnerCommander] = useState<string>("");
  const [cmdSearchQuery, setCmdSearchQuery] = useState<string>("");
  const [cmdSearchResults, setCmdSearchResults] = useState<CatalogCard[]>([]);
  const [searchingCmd, setSearchingCmd] = useState<boolean>(false);
  const [suggestColors, setSuggestColors] = useState<string[]>([]);
  const [includeUnownedCommanders, setIncludeUnownedCommanders] = useState<boolean>(false);
  const [suggestions, setSuggestions] = useState<ForgeCommanderSuggestion[]>([]);
  const [suggestLoading, setSuggestLoading] = useState<boolean>(false);

  // Step 4: Strategy, seed & offline flag
  const [preferredStrategy, setPreferredStrategy] = useState<string>("auto");
  const [secondaryStrategy, setSecondaryStrategy] = useState<string>("");
  const [seedInput, setSeedInput] = useState<number>(42);
  const [offlineOnly, setOfflineOnly] = useState<boolean>(true);

  // Step 4 & 5: Generation state & results
  const [generating, setGenerating] = useState<boolean>(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [response, setResponse] = useState<ForgeGenerateResponse | null>(null);
  const [activeProposalIdx, setActiveProposalIdx] = useState<number>(0);

  // Step 5/7 filters, display language, per-card printings & editing
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [availabilityFilter, setAvailabilityFilter] = useState<string>("all");
  const [displayLanguage, setDisplayLanguage] = useState<string>(() => {
    try {
      return sessionStorage.getItem("manateca:forgia-lang") || "it";
    } catch {
      return "it";
    }
  });
  const updateDisplayLanguage = useCallback((lang: string) => {
    setDisplayLanguage(lang);
    try {
      sessionStorage.setItem("manateca:forgia-lang", lang);
    } catch {
      /* ignore */
    }
  }, []);
  const [selectedPrintings, setSelectedPrintings] = useState<Record<string, ScryfallSearchResult>>({});
  const handleSelectCardPrinting = useCallback((card: ForgeCardEntry, printing: ScryfallSearchResult) => {
    const key = forgeCardIdentityKey(card);
    setSelectedPrintings((prev) => ({ ...prev, [key]: printing }));
  }, []);
  const handleResetCardPrinting = useCallback((card: ForgeCardEntry) => {
    const key = forgeCardIdentityKey(card);
    setSelectedPrintings((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);
  const [editedProposal, setEditedProposal] = useState<ForgeProposal | null>(null);
  const [evaluatingEdit, setEvaluatingEdit] = useState<boolean>(false);
  const [addCardQuery, setAddCardQuery] = useState<string>("");
  const [addCardResults, setAddCardResults] = useState<CatalogCard[]>([]);
  const [searchingAddCard, setSearchingAddCard] = useState<boolean>(false);

  // Step 9: Save draft deck & Mode B Wishlist export modal
  const [draftDeckName, setDraftDeckName] = useState<string>("");
  const [savingDeck, setSavingDeck] = useState<boolean>(false);
  const [savedDeckNotice, setSavedDeckNotice] = useState<string | null>(null);
  const [savedDeckId, setSavedDeckId] = useState<string | null>(null);
  const [showWishlistModal, setShowWishlistModal] = useState<boolean>(false);
  const [wishlists, setWishlists] = useState<WishlistList[]>([]);
  const [selectedWishlistId, setSelectedWishlistId] = useState<string>("");
  const [wishlistTransferring, setWishlistTransferring] = useState<boolean>(false);
  const [wishlistNotice, setWishlistNotice] = useState<string | null>(null);

  useEffect(() => {
    if (profiles.length > 0 && !profiles.some((p) => p.id === selectedProfileId)) {
      const def =
        profiles.find((p) => p.id === "house-group-b3") ??
        profiles.find((p) => p.id === "official-bracket-3") ??
        profiles[0];
      if (def) setSelectedProfileId(def.id);
    }
  }, [profiles, selectedProfileId]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === selectedProfileId) ?? null,
    [profiles, selectedProfileId],
  );

  // Active proposal reflects either live manual edits or selected generated proposal
  const activeProposal = useMemo(() => {
    if (editedProposal) return editedProposal;
    if (!response || response.proposals.length === 0) return null;
    return response.proposals[activeProposalIdx] ?? response.proposals[0];
  }, [editedProposal, response, activeProposalIdx]);

  const commandersList = useMemo(() => {
    const out: string[] = [];
    if (primaryCommander.trim()) out.push(primaryCommander.trim());
    if (partnerCommander.trim()) out.push(partnerCommander.trim());
    return out;
  }, [primaryCommander, partnerCommander]);

  const beginEditProfile = useCallback((prof?: ForgeProfile) => {
    if (prof) {
      setEditProfId(prof.is_builtin ? null : prof.id);
      setEditProfName(prof.is_builtin ? `${prof.name} (Personalizzato)` : prof.name);
      setEditProfBracket(prof.bracket);
      setEditProfIsHouse(true);
      setEditProfRules({ ...prof.rules });
      setEditExceptionsInput((prof.rules.onlyBasicLandsWithExceptions ?? []).join(", "));
    } else {
      setEditProfId(null);
      setEditProfName("Nuova Regola Gruppo");
      setEditProfBracket(3);
      setEditProfIsHouse(true);
      setEditProfRules({
        maxGameChangers: 3,
        allowMassLandDestruction: false,
        allowExtraTurnChains: false,
        allowEarlyTwoCardInfinite: false,
        allowInfiniteCombos: true,
        allowOppressiveLocks: false,
        minExpectedWinTurn: 6,
        onlyCommonsUncommons: false,
        onlyBasicLandsWithExceptions: [],
        notes: "",
      });
      setEditExceptionsInput("");
    }
    setEditingProfile(true);
  }, []);

  const handleSaveProfile = useCallback(async () => {
    if (!editProfName.trim()) return;
    setSavingProfile(true);
    try {
      const exceptions = editExceptionsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const saved = await labsApi.saveProfile({
        id: editProfId,
        name: editProfName.trim(),
        bracket: editProfBracket,
        isHouseRule: editProfIsHouse,
        rules: {
          ...editProfRules,
          onlyBasicLandsWithExceptions: exceptions,
        },
      });
      const updated = await labsApi.listProfiles();
      onProfilesUpdated(updated);
      setSelectedProfileId(saved.id);
      setEditingProfile(false);
    } catch (err) {
      setGenError(String(err));
    } finally {
      setSavingProfile(false);
    }
  }, [
    editProfId,
    editProfName,
    editProfBracket,
    editProfIsHouse,
    editProfRules,
    editExceptionsInput,
    onProfilesUpdated,
  ]);

  const handleSearchCommander = useCallback(async () => {
    if (!cmdSearchQuery.trim()) return;
    setSearchingCmd(true);
    try {
      const found = await labsApi.searchCatalog(
        cmdSearchQuery.trim(),
        suggestColors.length > 0 ? suggestColors : null,
        12,
      );
      setCmdSearchResults(found);
    } catch {
      setCmdSearchResults([]);
    } finally {
      setSearchingCmd(false);
    }
  }, [cmdSearchQuery, suggestColors]);

  const resolvedBudgetCents = useMemo<number | null>(() => {
    if (mode === "owned_only") return 0;
    if (budgetPreset === "unlimited") return null;
    if (budgetPreset === "custom") {
      const val = Number.parseFloat(customBudgetEur.replace(",", "."));
      return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) : 5000;
    }
    const parsed = Number.parseInt(budgetPreset, 10);
    return Number.isFinite(parsed) ? parsed * 100 : 0;
  }, [mode, budgetPreset, customBudgetEur]);

  const resolvedMaxSingleCents = useMemo<number | null>(() => {
    if (mode === "owned_only") return null;
    const val = Number.parseFloat(maxSingleCardEur.replace(",", "."));
    return Number.isFinite(val) && val > 0 ? Math.round(val * 100) : null;
  }, [mode, maxSingleCardEur]);

  const handleSuggestCommanders = useCallback(async () => {
    setSuggestLoading(true);
    setGenError(null);
    try {
      const list = await labsApi.suggestCommanders({
        mode,
        availability_policy: availabilityPolicy,
        profile_id: selectedProfileId || null,
        color_filter: suggestColors.length > 0 ? suggestColors : null,
        preferred_strategy: preferredStrategy !== "auto" ? preferredStrategy : null,
        limit: 5,
        budget_eur_cents: resolvedBudgetCents,
        max_card_price_eur_cents: resolvedMaxSingleCents,
        include_unowned_commanders: mode === "design_new" && includeUnownedCommanders,
      });
      setSuggestions(list);
    } catch (err) {
      setGenError(String(err));
    } finally {
      setSuggestLoading(false);
    }
  }, [
    mode,
    availabilityPolicy,
    selectedProfileId,
    suggestColors,
    preferredStrategy,
    resolvedBudgetCents,
    resolvedMaxSingleCents,
    includeUnownedCommanders,
  ]);

  const handleGenerate = useCallback(async () => {
    if (commandersList.length === 0) {
      setGenError("Seleziona almeno un comandante nello Step 3 prima di avviare la Forgia.");
      setStep(3);
      return;
    }
    setGenerating(true);
    setGenError(null);
    setSavedDeckNotice(null);
    setWishlistNotice(null);
    setEditedProposal(null);
    try {
      const res = await labsApi.forgeGenerate({
        commanders: commandersList,
        mode,
        availability_policy: availabilityPolicy,
        profile_id: selectedProfileId || null,
        preferred_strategy: preferredStrategy !== "auto" ? preferredStrategy : null,
        secondary_strategy: secondaryStrategy.trim() || null,
        target_deck_size: 100,
        offline_only: offlineOnly,
        seed: Number.isFinite(seedInput) ? seedInput : 42,
        budget_eur_cents: resolvedBudgetCents,
        max_card_price_eur_cents: resolvedMaxSingleCents,
        auto_complete_basic_lands: autoCompleteBasicLands,
        allow_unpriced_missing_cards: allowUnpricedMissing,
      });
      setResponse(res);
      setActiveProposalIdx(0);
      if (res.proposals.length > 0) {
        setDraftDeckName(`Bozza Forgia · ${res.proposals[0].title}`);
      }
      setStep(5);
    } catch (err) {
      setGenError(String(err));
    } finally {
      setGenerating(false);
    }
  }, [
    commandersList,
    mode,
    availabilityPolicy,
    selectedProfileId,
    preferredStrategy,
    secondaryStrategy,
    offlineOnly,
    seedInput,
    resolvedBudgetCents,
    resolvedMaxSingleCents,
    autoCompleteBasicLands,
    allowUnpricedMissing,
  ]);

  const handleCancelGeneration = useCallback(async () => {
    try {
      await labsApi.forgeCancel();
    } catch {
      // Ignore cancel IPC race
    }
  }, []);

  const selectVariant = useCallback(
    (idx: number) => {
      setActiveProposalIdx(idx);
      setEditedProposal(null);
      setSavedDeckNotice(null);
      if (response?.proposals[idx]) {
        setDraftDeckName(`Bozza Forgia · ${response.proposals[idx].title}`);
      }
    },
    [response],
  );

  // Manual single-card update WITHOUT full regeneration
  const applyManualEntriesUpdate = useCallback(
    async (nextEntries: DeckCheckInputCard[]) => {
      if (!activeProposal) return;
      setEvaluatingEdit(true);
      setGenError(null);
      try {
        const updated = await labsApi.forgeEvaluate({
          deck_name: activeProposal.title,
          commanders: activeProposal.commanders,
          entries: nextEntries,
          mode,
          availability_policy: availabilityPolicy,
          profile_id: selectedProfileId || null,
          preferred_strategy: preferredStrategy !== "auto" ? preferredStrategy : null,
        });
        setEditedProposal({
          ...updated,
          variant_kind: activeProposal.variant_kind,
          variant_label: `${activeProposal.variant_label} (Personalizzata)`,
          title: activeProposal.title,
        });
      } catch (err) {
        setGenError(String(err));
      } finally {
        setEvaluatingEdit(false);
      }
    },
    [activeProposal, mode, availabilityPolicy, selectedProfileId, preferredStrategy],
  );

  const handleAdjustCardQty = useCallback(
    (cardName: string, delta: number) => {
      if (!activeProposal) return;
      const mapped: DeckCheckInputCard[] = activeProposal.cards
        .map((c) => ({
          name: c.name,
          oracle_id: c.oracle_id ?? null,
          quantity: c.name === cardName ? Math.max(0, c.quantity + delta) : c.quantity,
          commander: c.is_commander,
          companion: false,
          sideboard: false,
        }))
        .filter((e) => e.quantity > 0);
      void applyManualEntriesUpdate(mapped);
    },
    [activeProposal, applyManualEntriesUpdate],
  );

  const handleSearchReplacementCard = useCallback(async () => {
    if (!addCardQuery.trim()) return;
    setSearchingAddCard(true);
    try {
      const ciFilter = activeProposal?.validation.color_identity ?? null;
      const found = await labsApi.searchCatalog(addCardQuery.trim(), ciFilter, 15);
      setAddCardResults(found);
    } catch {
      setAddCardResults([]);
    } finally {
      setSearchingAddCard(false);
    }
  }, [addCardQuery, activeProposal]);

  const handleAddCardToProposal = useCallback(
    (card: CatalogCard) => {
      if (!activeProposal) return;
      const existing = activeProposal.cards.find(
        (c) => c.name.toLowerCase() === card.name.toLowerCase(),
      );
      const nextEntries: DeckCheckInputCard[] = existing
        ? activeProposal.cards.map((c) => ({
            name: c.name,
            oracle_id: c.oracle_id ?? null,
            quantity: c.name === existing.name ? c.quantity + 1 : c.quantity,
            commander: c.is_commander,
            companion: false,
            sideboard: false,
          }))
        : [
            ...activeProposal.cards.map((c) => ({
              name: c.name,
              oracle_id: c.oracle_id ?? null,
              quantity: c.quantity,
              commander: c.is_commander,
              companion: false,
              sideboard: false,
            })),
            {
              name: card.name,
              oracle_id: card.oracle_id ?? null,
              quantity: 1,
              commander: false,
              companion: false,
              sideboard: false,
            },
          ];
      void applyManualEntriesUpdate(nextEntries);
    },
    [activeProposal, applyManualEntriesUpdate],
  );

  // Step 9: Save ONLY as new draft deck
  const handleSaveDraftDeck = useCallback(async () => {
    if (!activeProposal) return;
    const finalName = draftDeckName.trim() || `Bozza Forgia · ${activeProposal.title}`;
    setSavingDeck(true);
    setGenError(null);
    try {
      const deckEntries: DeckEntry[] = activeProposal.cards.map((c) => {
        const pinned = selectedPrintings[forgeCardIdentityKey(c)];
        const scryfallId = pinned?.scryfall_id ?? c.scryfall_id;
        return {
          name: c.name,
          quantity: c.quantity,
          commander: c.is_commander,
          scryfall_id:
            scryfallId && UUID_REGEX.test(scryfallId) ? scryfallId : undefined,
          oracle_id: c.oracle_id && UUID_REGEX.test(c.oracle_id) ? c.oracle_id : undefined,
        };
      });
      const newDeckId = crypto.randomUUID();
      await collectionTools.saveDeck({
        id: newDeckId,
        name: finalName,
        cards: deckEntries,
        format: "commander",
        display_language: displayLanguage,
      });
      setSavedDeckId(newDeckId);
      setSavedDeckNotice(
        `Nuovo mazzo bozza «${finalName}» salvato in Mazzi senza modificare inventario, prestiti o mazzi esistenti.`,
      );
    } catch (err) {
      setGenError(String(err));
    } finally {
      setSavingDeck(false);
    }
  }, [activeProposal, draftDeckName, selectedPrintings, displayLanguage]);

  const missingProposalCards = useMemo(() => {
    if (!activeProposal) return [];
    return activeProposal.cards.filter((c) => c.missing_quantity > 0);
  }, [activeProposal]);

  const handleOpenWishlistModal = useCallback(async () => {
    try {
      const lists = await api.getWishlists();
      setWishlists(lists);
      if (lists.length > 0 && !selectedWishlistId) {
        setSelectedWishlistId(lists[0].id);
      }
    } catch {
      setWishlists([]);
    }
    setShowWishlistModal(true);
  }, [selectedWishlistId]);

  const handleConfirmSendMissingToWishlist = useCallback(async () => {
    if (missingProposalCards.length === 0) return;
    setWishlistTransferring(true);
    setGenError(null);
    let added = 0;
    let skipped = 0;
    try {
      for (const c of missingProposalCards) {
        if (!c.scryfall_id || !c.set_code || !c.collector_number) {
          // Resolve local catalog metadata before calling addToWishlist
          const matches = await labsApi.searchCatalog(c.name, null, 3);
          const match =
            matches.find((m) => m.name.toLowerCase() === c.name.toLowerCase()) ?? matches[0];
          if (!match || !match.scryfall_id || !match.set_code || !match.collector_number) {
            skipped += 1;
            continue;
          }
          await api.addToWishlist(
            {
              scryfall_id: match.scryfall_id,
              oracle_id: match.oracle_id ?? null,
              card_name: c.name,
              set_code: match.set_code,
              collector_number: match.collector_number,
              set_name: match.set_code.toUpperCase(),
              rarity: match.rarity ?? null,
              mana_cost: match.mana_cost ?? null,
              type_line: match.type_line,
              image_url: match.image_normal ?? null,
              image_small: match.image_small ?? null,
              desired_quantity: c.missing_quantity,
              estimated_price_eur:
                c.price_eur_cents != null ? c.price_eur_cents / 100 : null,
              notes: `Generato da Forgia · ${activeProposal?.title ?? "Bozza"}`,
            },
            selectedWishlistId || undefined,
          );
          added += 1;
        } else {
          await api.addToWishlist(
            {
              scryfall_id: c.scryfall_id,
              oracle_id: c.oracle_id ?? null,
              card_name: c.name,
              set_code: c.set_code,
              collector_number: c.collector_number,
              set_name: c.set_code.toUpperCase(),
              rarity: c.rarity ?? null,
              mana_cost: c.mana_cost ?? null,
              type_line: c.type_line,
              desired_quantity: c.missing_quantity,
              estimated_price_eur:
                c.price_eur_cents != null ? c.price_eur_cents / 100 : null,
              notes: `Generato da Forgia · ${activeProposal?.title ?? "Bozza"}`,
            },
            selectedWishlistId || undefined,
          );
          added += 1;
        }
      }
      setShowWishlistModal(false);
      setWishlistNotice(
        skipped > 0
          ? `Aggiunte ${added} carte alla Wishlist (${skipped} carte base o prive di stampa Scryfall locale saltate).`
          : `Aggiunte ${added} carte mancanti alla Wishlist selezionata.`,
      );
    } catch (err) {
      setGenError(String(err));
    } finally {
      setWishlistTransferring(false);
    }
  }, [missingProposalCards, selectedWishlistId, activeProposal]);

  const roleBuckets = useMemo(() => {
    if (!activeProposal) return [];
    return Array.from(new Set(activeProposal.cards.map((c) => c.role_bucket)));
  }, [activeProposal]);

  return (
    <div className="space-y-3.5 min-w-0">
      {/* Stepper Header Dossier */}
      <section className="codex-paper-grain p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <h2 className="text-sm font-semibold text-[var(--codex-ink-paper)] font-serif inline-flex items-center gap-2">
              <Hammer className="h-4 w-4 text-[var(--codex-gold)] shrink-0" aria-hidden="true" />
              Forgia dei Comandanti · Dossier in 9 Capitoli
            </h2>
            <p className="text-[11px] text-[var(--codex-ink-muted)]">
              Costruzione Commander spiegabile e offline-first, con profili Bracket / regole del gruppo e verifica reale delle copie.
            </p>
          </div>
          {response && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-[var(--codex-sage)]/40 bg-[var(--codex-sage)]/15 px-2 py-0.5 text-[11px] text-[var(--codex-sage)]">
                Pool: {response.pool_report.legal_usable_nonlands} non-terre +{" "}
                {response.pool_report.legal_usable_lands} terre ({response.pool_report.elapsed_ms} ms)
              </span>
            </div>
          )}
        </div>

        {/* Clean scrollable 9-step nav with completion checkmarks via Codex bookmark tabs */}
        <div className="codex-tabs flex items-center gap-1.5 overflow-x-auto pb-1" role="tablist">
          {WIZARD_STEPS.map((s) => {
            const disabled = s.num >= 5 && !response && !activeProposal;
            const active = step === s.num;
            const isCompleted = s.num < step;
            return (
              <button
                key={s.num}
                type="button"
                data-forgia-step={s.num}
                disabled={disabled}
                onClick={() => setStep(s.num)}
                aria-selected={active}
                className={`codex-bookmark-tab shrink-0 text-xs ${
                  active
                    ? "is-active font-semibold shadow-sm"
                    : disabled
                      ? "opacity-40 cursor-not-allowed"
                      : ""
                }`}
              >
                {isCompleted ? (
                  <CheckCircle2 className="h-3 w-3 text-[var(--codex-sage,#4a7c59)] shrink-0" aria-hidden="true" />
                ) : (
                  <span className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${
                    active
                      ? "bg-[var(--codex-gold)] text-[#1c1612]"
                      : "bg-[var(--codex-leather-deep)] text-[var(--codex-ink-muted)] border border-[var(--codex-border)]"
                  }`}>
                    {s.num}
                  </span>
                )}
                <span>Cap. {s.num}: {s.label}</span>
              </button>
            );
          })}
        </div>

        {/* Current Choices Summary Bar (Riepilogo scelte correnti come etichette dossier) */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--codex-border)] text-[11px]">
          <span className="text-[var(--codex-brass)] font-semibold uppercase tracking-wider text-[10px]">Etichette Dossier:</span>
          <span className="inline-flex items-center gap-1 rounded bg-[var(--codex-leather)] border border-[var(--codex-border)] px-2.5 py-0.5 text-[var(--codex-ink-paper)] shadow-sm">
            {activeProfile?.is_house_rule ? (
              <span className="text-[var(--codex-sage)] font-bold">[Regole Gruppo]</span>
            ) : (
              <span className="text-[var(--codex-gold)] font-bold">[WotC Bracket {activeProfile?.bracket}]</span>
            )}
            <span>{activeProfile?.name || "Nessun profilo"}</span>
          </span>

          <span className="inline-flex items-center gap-1 rounded bg-[var(--codex-leather)] border border-[var(--codex-border)] px-2.5 py-0.5 text-[var(--codex-ink-paper)] shadow-sm">
            <span className="text-[var(--codex-ink-muted)]">Policy:</span>
            <span>{POLICY_OPTIONS.find((p) => p.id === availabilityPolicy)?.label || availabilityPolicy}</span>
          </span>

          <span className="inline-flex items-center gap-1 rounded bg-[var(--codex-leather)] border border-[var(--codex-border)] px-2.5 py-0.5 text-[var(--codex-ink-paper)] shadow-sm truncate max-w-[200px]" title={commandersList.join(" + ")}>
            <span className="text-[var(--codex-ink-muted)]">Cmd:</span>
            <span>{commandersList.join(" + ") || "Non impostato"}</span>
          </span>

          <span className="inline-flex items-center gap-1 rounded bg-[var(--codex-leather)] border border-[var(--codex-border)] px-2.5 py-0.5 text-[var(--codex-ink-paper)] shadow-sm">
            <span className="text-[var(--codex-ink-muted)]">Strategia:</span>
            <span>{preferredStrategy || "Auto"}</span>
          </span>

          {activeProposal && (
            <span className="inline-flex items-center gap-1 rounded bg-[var(--codex-leather)] border border-[var(--codex-sage)]/50 px-2.5 py-0.5 text-[var(--codex-sage)] shadow-sm">
              <CheckCircle2 className="h-3 w-3" />
              Mazzo {activeProposal.stats.total_cards} carte
            </span>
          )}
        </div>

        {genError && (
          <div className="rounded-lg border border-rose-500/50 bg-rose-950/40 px-3 py-2 text-xs text-rose-200 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 text-rose-300 shrink-0" />
              {genError}
            </span>
            <button
              type="button"
              onClick={() => setGenError(null)}
              className="text-rose-300 hover:text-rose-100"
              aria-label="Chiudi avviso"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </section>

      {/* STEP 1: Rule Profile & Editable House Rules */}
      {step === 1 && (
        <section className="codex-deckle-edge p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--codex-ink-paper)] font-serif">
                Capitolo 1 · Profilo Regole &amp; Regole del Gruppo
              </h3>
              <p className="text-[11px] text-[var(--codex-ink-muted)]">
                Fonte regole ufficiali:{" "}
                <span className="text-[var(--codex-gold)]">
                  Wizards of the Coast Commander B&amp;R (agg. 9 feb 2026) &amp; Commander Brackets (53 Game Changers; verificato 15 nov 2026).
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => beginEditProfile()}
              className="rounded-lg border border-[var(--codex-gold)]/50 bg-[var(--codex-parchment-warm)] px-2.5 py-1 text-xs font-medium text-[var(--codex-gold)] hover:bg-[var(--codex-brass)] hover:text-[#1c1612] inline-flex items-center gap-1.5 transition-colors"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Nuovo profilo casalingo
            </button>
          </div>

          <div className="space-y-3">
            {/* Sezione Profili Ufficiali */}
            <div className="space-y-1.5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--codex-gold)]">
                Profili Ufficiali Commander (WotC Brackets 1–5)
              </h4>
              <div className="grid gap-2.5 md:grid-cols-2">
                {profiles.filter((p) => !p.is_house_rule).map((prof) => {
                  const selected = prof.id === selectedProfileId;
                  return (
                    <div
                      key={prof.id}
                      className={`rounded-lg border p-3 transition-colors flex flex-col justify-between gap-2 ${
                        selected
                          ? "border-[var(--codex-brass)] bg-[var(--codex-parchment-warm)] ring-1 ring-[var(--codex-gold)]"
                          : "border-[var(--codex-border)] bg-[var(--codex-leather)] hover:border-[var(--codex-brass)]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          data-profile-id={prof.id}
                          onClick={() => setSelectedProfileId(prof.id)}
                          className="text-left flex-1 min-w-0 space-y-1"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-[var(--codex-ink-paper)]">{prof.name}</span>
                            <span className="rounded-full px-2 py-0.5 text-[10px] font-medium border border-[var(--codex-gold)]/40 bg-[var(--codex-gold)]/10 text-[var(--codex-gold)]">
                              Bracket {prof.bracket}
                            </span>
                          </div>
                          <p className="text-[11px] text-[var(--codex-ink-muted)] leading-snug">{prof.rules.notes}</p>
                        </button>
                        <button
                          type="button"
                          onClick={() => beginEditProfile(prof)}
                          className="shrink-0 rounded border border-[var(--codex-border)] bg-[var(--codex-leather-deep)] px-2 py-0.5 text-[11px] text-[var(--codex-ink-muted)] hover:text-[var(--codex-ink-paper)] hover:border-[var(--codex-brass)]"
                        >
                          Modifica
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1 text-[10px] text-[var(--codex-ink-muted)]">
                        <span className="rounded bg-[var(--codex-leather-deep)] px-1.5 py-0.5 border border-[var(--codex-border)]">
                          Max GC: {prof.rules.maxGameChangers ?? "Illimitati"}
                        </span>
                        {prof.rules.onlyCommonsUncommons && (
                          <span className="rounded bg-[var(--codex-leather-deep)] px-1.5 py-0.5 border border-[var(--codex-border)]">
                            Solo C/U
                          </span>
                        )}
                        {!prof.rules.allowMassLandDestruction && (
                          <span className="rounded bg-[var(--codex-leather-deep)] px-1.5 py-0.5 border border-[var(--codex-border)]">
                            No MLD
                          </span>
                        )}
                        {!prof.rules.allowOppressiveLocks && (
                          <span className="rounded bg-[var(--codex-leather-deep)] px-1.5 py-0.5 border border-[var(--codex-border)]">
                            No Lock
                          </span>
                        )}
                        {prof.rules.minExpectedWinTurn && (
                          <span className="rounded bg-[var(--codex-leather-deep)] px-1.5 py-0.5 border border-[var(--codex-border)]">
                            Vittoria min T{prof.rules.minExpectedWinTurn}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Sezione Regole House Rules del Gruppo (sigillo salvia/cobalto sobrio, zero blu elettrico) */}
            <div className="pt-2 border-t border-[var(--codex-border)] space-y-1.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--codex-sage)]">
                  Regole del Tuo Gruppo (House Rules)
                </h4>
                <span className="text-[11px] text-[var(--codex-ink-muted)]">Regole personalizzate e salvate localmente</span>
              </div>
              <div className="grid gap-2.5 md:grid-cols-2">
                {profiles.filter((p) => p.is_house_rule).map((prof) => {
                  const selected = prof.id === selectedProfileId;
                  return (
                    <div
                      key={prof.id}
                      className={`rounded-lg border p-3 transition-colors flex flex-col justify-between gap-2 ${
                        selected
                          ? "border-[var(--codex-sage)] bg-[var(--codex-parchment-warm)] ring-1 ring-[var(--codex-sage)]"
                          : "border-[var(--codex-border)] bg-[var(--codex-leather)] hover:border-[var(--codex-sage)]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          data-profile-id={prof.id}
                          onClick={() => setSelectedProfileId(prof.id)}
                          className="text-left flex-1 min-w-0 space-y-1"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-[var(--codex-ink-paper)]">{prof.name}</span>
                            <span className="rounded-full px-2 py-0.5 text-[10px] font-medium border border-[var(--codex-sage)]/40 bg-[var(--codex-sage)]/15 text-[var(--codex-sage)]">
                              House Rule
                            </span>
                          </div>
                          <p className="text-[11px] text-[var(--codex-ink-muted)] leading-snug">{prof.rules.notes}</p>
                        </button>
                        <button
                          type="button"
                          onClick={() => beginEditProfile(prof)}
                          className="shrink-0 rounded border border-[var(--codex-border)] bg-[var(--codex-leather-deep)] px-2 py-0.5 text-[11px] text-[var(--codex-ink-muted)] hover:text-[var(--codex-ink-paper)] hover:border-[var(--codex-sage)]"
                        >
                          Modifica
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1 text-[10px] text-[var(--codex-ink-muted)]">
                        <span className="rounded bg-[var(--codex-leather-deep)] px-1.5 py-0.5 border border-[var(--codex-border)]">
                          Max GC: {prof.rules.maxGameChangers ?? "Illimitati"}
                        </span>
                        {prof.rules.onlyCommonsUncommons && (
                          <span className="rounded bg-[var(--codex-leather-deep)] px-1.5 py-0.5 border border-[var(--codex-border)]">
                            Solo C/U
                          </span>
                        )}
                        {!prof.rules.allowMassLandDestruction && (
                          <span className="rounded bg-[var(--codex-leather-deep)] px-1.5 py-0.5 border border-[var(--codex-border)]">
                            No MLD
                          </span>
                        )}
                        {!prof.rules.allowOppressiveLocks && (
                          <span className="rounded bg-[var(--codex-leather-deep)] px-1.5 py-0.5 border border-[var(--codex-border)]">
                            No Lock
                          </span>
                        )}
                        {prof.rules.minExpectedWinTurn && (
                          <span className="rounded bg-[var(--codex-leather-deep)] px-1.5 py-0.5 border border-[var(--codex-border)]">
                            Vittoria min T{prof.rules.minExpectedWinTurn}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {editingProfile && (
            <div className="rounded-xl border border-sky-400/45 bg-slate-900/90 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-sky-100">
                  Editor Regole del Profilo
                </h4>
                <button
                  type="button"
                  onClick={() => setEditingProfile(false)}
                  className="text-slate-400 hover:text-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Nome profilo</span>
                  <input
                    type="text"
                    value={editProfName}
                    onChange={(e) => setEditProfName(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </label>
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Bracket di riferimento (1-5)</span>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={editProfBracket}
                    onChange={(e) => setEditProfBracket(Number(e.target.value) || 3)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </label>
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Max Game Changers (vuoto = illimitati)</span>
                  <input
                    type="number"
                    min={0}
                    value={editProfRules.maxGameChangers ?? ""}
                    onChange={(e) =>
                      setEditProfRules((prev) => ({
                        ...prev,
                        maxGameChangers: e.target.value === "" ? null : Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </label>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs text-slate-200">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editProfRules.onlyCommonsUncommons}
                    onChange={(e) =>
                      setEditProfRules((p) => ({ ...p, onlyCommonsUncommons: e.target.checked }))
                    }
                  />
                  Solo Comuni e Non Comuni
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!editProfRules.allowMassLandDestruction}
                    onChange={(e) =>
                      setEditProfRules((p) => ({
                        ...p,
                        allowMassLandDestruction: !e.target.checked,
                      }))
                    }
                  />
                  Vieta Distruzione Terre (MLD)
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!editProfRules.allowExtraTurnChains}
                    onChange={(e) =>
                      setEditProfRules((p) => ({
                        ...p,
                        allowExtraTurnChains: !e.target.checked,
                      }))
                    }
                  />
                  Vieta catene Turni Extra
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!editProfRules.allowInfiniteCombos}
                    onChange={(e) =>
                      setEditProfRules((p) => ({
                        ...p,
                        allowInfiniteCombos: !e.target.checked,
                      }))
                    }
                  />
                  Vieta combo infinite
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!editProfRules.allowOppressiveLocks}
                    onChange={(e) =>
                      setEditProfRules((p) => ({
                        ...p,
                        allowOppressiveLocks: !e.target.checked,
                      }))
                    }
                  />
                  Segnala Lock oppressivi
                </label>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Eccezioni terre non base (separate da virgola)</span>
                  <input
                    type="text"
                    value={editExceptionsInput}
                    onChange={(e) => setEditExceptionsInput(e.target.value)}
                    placeholder="Evolving Wilds, Terramorphic Expanse"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </label>
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Note / Rule 0</span>
                  <input
                    type="text"
                    value={editProfRules.notes}
                    onChange={(e) =>
                      setEditProfRules((p) => ({ ...p, notes: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingProfile(false)}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  disabled={savingProfile}
                  onClick={() => void handleSaveProfile()}
                  className="rounded-lg border border-amber-400/60 bg-amber-500/20 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-500/30 inline-flex items-center gap-1.5"
                >
                  {savingProfile && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Salva profilo regole
                </button>
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="rounded-lg border border-amber-400/60 bg-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 inline-flex items-center gap-1.5"
            >
              Continua: Disponibilità &amp; Budget
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* STEP 2: Availability Policy (A/B/C) & EUR Budget for Missing Cards */}
      {step === 2 && (
        <section className="codex-deckle-edge p-4 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-[var(--codex-ink-paper)] font-serif">
              Capitolo 2 · Politica Disponibilità Collezione &amp; Budget Carte Mancanti
            </h3>
            <p className="text-xs text-slate-400">
              Le carte già presenti nel tuo inventario costano sempre{" "}
              <strong className="text-emerald-300">0,00 €</strong>. Eventuali limiti di budget si applicano esclusivamente alle carte mancanti. Profilo attivo:{" "}
              <strong className="text-amber-200">{activeProfile?.name ?? "Standard"}</strong>
            </p>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <button
              type="button"
              data-forgia-mode="owned_only"
              onClick={() => setMode("owned_only")}
              className={`rounded-xl border p-3.5 text-left space-y-1 transition-colors ${
                mode === "owned_only"
                  ? "border-amber-400 bg-amber-500/15"
                  : "border-slate-700 bg-slate-900/60 hover:border-amber-400/40"
              }`}
            >
              <div className="text-sm font-semibold text-amber-100">
                Solo le mie carte (Modalità A / B · 0,00 €)
              </div>
              <p className="text-xs text-slate-300">
                Costruisce il mazzo esclusivamente con carte del tuo inventario secondo la politica fisica scelta. Non inventa carte non possedute.
              </p>
            </button>
            <button
              type="button"
              data-forgia-mode="design_new"
              onClick={() => setMode("design_new")}
              className={`rounded-xl border p-3.5 text-left space-y-1 transition-colors ${
                mode === "design_new"
                  ? "border-sky-400 bg-sky-500/15"
                  : "border-slate-700 bg-slate-900/60 hover:border-sky-400/40"
              }`}
            >
              <div className="text-sm font-semibold text-sky-100">
                Collezione + Catalogo Magic (Modalità C con Budget EUR)
              </div>
              <p className="text-xs text-slate-300">
                Parte dalle tue carte possedute (0,00 €) e integra sinergie, combo e terre dal catalogo Magic rispettando il budget impostato per le sole carte mancanti.
              </p>
            </button>
          </div>

          {/* Physical availability policy */}
          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-amber-200/90">
              Copie utilizzabili dall&apos;inventario
            </div>
            <div className="grid gap-2.5 md:grid-cols-3">
              {POLICY_OPTIONS.map((pol) => (
                <button
                  key={pol.id}
                  type="button"
                  data-forgia-policy={pol.id}
                  onClick={() => setAvailabilityPolicy(pol.id)}
                  className={`rounded-lg border p-2.5 text-left space-y-1 ${
                    availabilityPolicy === pol.id
                      ? "border-amber-400 bg-amber-500/15"
                      : "border-slate-700/80 bg-slate-900/60 hover:border-amber-400/40"
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-100">{pol.label}</div>
                  <div className="text-[11px] text-slate-400">{pol.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* EUR Budget panel for Mode C */}
          {mode === "design_new" && (
            <div className="rounded-xl border border-sky-400/35 bg-sky-950/20 p-4 space-y-3">
              <div className="text-xs font-semibold text-sky-100 inline-flex items-center gap-1.5">
                <Coins className="h-4 w-4 text-sky-300" />
                Budget massimo per le sole carte mancanti (EUR)
              </div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: "0", label: "0 € (solo aggiunte a costo zero)" },
                    { id: "25", label: "Fino a 25 €" },
                    { id: "50", label: "Fino a 50 €" },
                    { id: "100", label: "Fino a 100 €" },
                    { id: "custom", label: "Personalizzato €" },
                    { id: "unlimited", label: "Senza limite di budget" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-forgia-budget={opt.id}
                    onClick={() => setBudgetPreset(opt.id)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                      budgetPreset === opt.id
                        ? "border-sky-300 bg-sky-500/25 text-sky-100"
                        : "border-slate-700 bg-slate-900/75 text-slate-300 hover:border-sky-400/50"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {budgetPreset === "custom" && (
                  <label className="text-xs text-slate-300 space-y-1">
                    <span>Budget massimo totale carte mancanti (€)</span>
                    <input
                      type="text"
                      value={customBudgetEur}
                      onChange={(e) => setCustomBudgetEur(e.target.value)}
                      placeholder="Es. 40"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                    />
                  </label>
                )}
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Tetto opzionale singola carta mancante (€, vuoto = nessun tetto)</span>
                  <input
                    type="text"
                    value={maxSingleCardEur}
                    onChange={(e) => setMaxSingleCardEur(e.target.value)}
                    placeholder="Es. 5"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                  />
                </label>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={allowUnpricedMissing}
                  onChange={(e) => setAllowUnpricedMissing(e.target.checked)}
                />
                Consenti carte mancanti senza prezzo EUR verificato (mai conteggiate come 0 €; il mazzo verrà marcato «Budget parziale»)
              </label>
            </div>
          )}

          {/* Standard basic land completion toggle */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/65 p-3.5 space-y-1.5">
            <label className="inline-flex items-start gap-2 text-xs text-slate-100 cursor-pointer">
              <input
                type="checkbox"
                checked={autoCompleteBasicLands}
                onChange={(e) => setAutoCompleteBasicLands(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                <strong>Completa automaticamente la base di mana con Terre Base standard (35–38 terre)</strong>
                <span className="block text-[11px] text-slate-400">
                  Se hai registrato poche terre base in inventario (es. 1 Montagna), aggiunge le terre base standard mancanti segnalandole esplicitamente come «da reperire». Se disattivato, eventuali carenze di terre non vengono mai rimpiazzate da magie non-terra.
                </span>
              </span>
            </label>
          </div>

          <div className="flex justify-between">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
            >
              Indietro
            </button>
            <button
              type="button"
              onClick={() => {
                setStep(3);
                if (suggestions.length === 0) {
                  void handleSuggestCommanders();
                }
              }}
              className="rounded-lg border border-amber-400/60 bg-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 inline-flex items-center gap-1.5"
            >
              Continua: Comandante dall&apos;Inventario
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* STEP 3: Recommended Owned Commanders & Search */}
      {step === 3 && (
        <section className="codex-deckle-edge p-4 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-[var(--codex-ink-paper)] font-serif">
              Capitolo 3 · Scelta del Comandante Consigliato dal Tuo Inventario
            </h3>
            <p className="text-xs text-slate-400">
              La Forgia analizza i comandanti realmente presenti nella tua collezione (secondo disponibilità, Bracket e strategie supportate).
            </p>
          </div>

          {/* Commander inputs + manual search */}
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-xs text-slate-300 space-y-1">
              <span>Comandante principale *</span>
              <input
                type="text"
                data-forgia-commander-input="primary"
                value={primaryCommander}
                onChange={(e) => setPrimaryCommander(e.target.value)}
                placeholder="Es. Kinnan, Bonder Prodigy"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
              />
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>Partner / Background / Doctor&apos;s Companion (opzionale)</span>
              <input
                type="text"
                data-forgia-commander-input="partner"
                value={partnerCommander}
                onChange={(e) => setPartnerCommander(e.target.value)}
                placeholder="Es. Thrasios, Triton Hero"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
              />
            </label>
          </div>

          {/* Search & Smart Suggester */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-300 mr-1">Filtro colori:</span>
                {WUBRG.map((col) => {
                  const active = suggestColors.includes(col);
                  return (
                    <button
                      key={col}
                      type="button"
                      onClick={() =>
                        setSuggestColors((prev) =>
                          prev.includes(col) ? prev.filter((c) => c !== col) : [...prev, col],
                        )
                      }
                      className={`h-6 w-6 rounded-full border text-[11px] font-bold ${
                        active
                          ? "border-amber-300 bg-amber-500/25 text-amber-100"
                          : "border-slate-700 bg-slate-950 text-slate-400"
                      }`}
                    >
                      {col}
                    </button>
                  );
                })}
                {mode === "design_new" && (
                  <label className="ml-3 inline-flex items-center gap-1.5 text-[11px] text-sky-200">
                    <input
                      type="checkbox"
                      checked={includeUnownedCommanders}
                      onChange={(e) => setIncludeUnownedCommanders(e.target.checked)}
                    />
                    Includi anche comandanti non posseduti
                  </label>
                )}
              </div>

              <button
                type="button"
                data-forgia-action="suggest-commanders"
                disabled={suggestLoading}
                onClick={() => void handleSuggestCommanders()}
                className="rounded-lg border border-sky-400/55 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-500/25 inline-flex items-center gap-1.5"
              >
                {suggestLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Compass className="h-3.5 w-3.5" />
                )}
                Analizza comandanti posseduti
              </button>
            </div>

            {/* Catalog quick search */}
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={cmdSearchQuery}
                onChange={(e) => setCmdSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSearchCommander();
                }}
                placeholder="Cerca manualmente un comandante per nome..."
                className="flex-1 min-w-[200px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
              />
              <button
                type="button"
                disabled={searchingCmd}
                onClick={() => void handleSearchCommander()}
                className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs text-slate-100 hover:border-amber-400/50 inline-flex items-center gap-1.5"
              >
                {searchingCmd ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                Cerca
              </button>
            </div>

            {cmdSearchResults.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {cmdSearchResults.map((c) => (
                  <button
                    key={c.canonical_key}
                    type="button"
                    onClick={() => {
                      if (!primaryCommander.trim()) setPrimaryCommander(c.name);
                      else if (c.name !== primaryCommander) setPartnerCommander(c.name);
                    }}
                    className="rounded-md border border-slate-700 bg-slate-950/90 px-2.5 py-1 text-[11px] text-slate-200 hover:border-amber-400/60"
                  >
                    {c.name} ({c.color_identity.join("") || "C"})
                  </button>
                ))}
              </div>
            )}

            {suggestions.length > 0 ? (
              <div className="grid gap-2.5 md:grid-cols-2">
                {suggestions.map((sg) => (
                  <div
                    key={sg.name}
                    className="rounded-lg border border-slate-700/80 bg-slate-950/90 p-3 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-amber-100 flex flex-wrap items-center gap-1.5">
                          <span>{sg.name}</span>
                          <span className="text-[11px] text-slate-400">
                            [{sg.color_identity.join("") || "C"}]
                          </span>
                          {sg.owned_physical > 0 && (
                            <span className="rounded bg-emerald-500/15 border border-emerald-400/40 px-1.5 py-0.5 text-[10px] text-emerald-200">
                              Posseduto ({sg.physically_available}/{sg.owned_physical})
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">{sg.type_line}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPrimaryCommander(sg.name);
                          setPartnerCommander("");
                        }}
                        className="rounded border border-amber-400/50 bg-amber-500/15 px-2 py-1 text-[11px] text-amber-100 hover:bg-amber-500/25 shrink-0"
                      >
                        Scegli
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-300">{sg.summary_reason}</p>
                    {sg.detected_strategies.length > 0 && (
                      <div className="text-[10px] text-sky-200/90">
                        Strategie: {sg.detected_strategies.join(" · ")}
                        {sg.estimated_missing_cost_eur_cents != null && sg.estimated_missing_cost_eur_cents > 0
                          ? ` · Completamento stimato: ${formatEurCents(sg.estimated_missing_cost_eur_cents)}`
                          : ""}
                      </div>
                    )}
                    {sg.partner_options.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {sg.partner_options.map((po) => (
                          <button
                            key={po.name}
                            type="button"
                            onClick={() => {
                              setPrimaryCommander(sg.name);
                              setPartnerCommander(po.name);
                            }}
                            className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-200 hover:bg-sky-500/20"
                          >
                            + {po.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              !suggestLoading && (
                <p className="text-xs text-slate-400">
                  Premi «Analizza comandanti posseduti» per vedere i migliori comandanti presenti nel tuo inventario (oppure scrivi il nome manualmente sopra).
                </p>
              )
            )}
          </div>

          <div className="flex justify-between">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
            >
              Indietro
            </button>
            <button
              type="button"
              onClick={() => setStep(4)}
              className="rounded-lg border border-amber-400/60 bg-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 inline-flex items-center gap-1.5"
            >
              Continua: Strategia &amp; Generazione
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* STEP 4: Strategy, Seed & Pool Generation */}
      {step === 4 && (
        <section className="codex-deckle-edge p-4 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[var(--codex-ink-paper)] font-serif">
                Capitolo 4 · Strategia Consigliata &amp; Analisi Pool
              </h3>
              <p className="text-xs text-slate-400">
                Comandante selezionato:{" "}
                <strong className="text-amber-200">
                  {commandersList.join(" + ") || "Nessuno"}
                </strong>
              </p>
            </div>
            {generating && (
              <button
                type="button"
                onClick={() => void handleCancelGeneration()}
                className="rounded-lg border border-rose-400/60 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/25"
              >
                Annulla generazione
              </button>
            )}
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-xs text-slate-300 space-y-1">
              <span>Strategia primaria</span>
              <select
                value={preferredStrategy}
                onChange={(e) => setPreferredStrategy(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              >
                {STRATEGY_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-slate-300 space-y-1">
              <span>Strategia alternativa (guida la 3ª proposta)</span>
              <select
                value={secondaryStrategy}
                onChange={(e) => setSecondaryStrategy(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              >
                <option value="">Automatica (sub-tema / economica)</option>
                {STRATEGY_OPTIONS.filter((o) => o.id !== "auto").map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-xs text-slate-300 space-y-1">
              <span>Seed deterministico (riproducibilità)</span>
              <input
                type="number"
                value={seedInput}
                onChange={(e) => setSeedInput(Number(e.target.value) || 42)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              />
            </label>
            <div className="flex items-end">
              <label className="inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/75 px-3 py-2 text-xs text-slate-200 w-full">
                <input
                  type="checkbox"
                  checked={offlineOnly}
                  onChange={(e) => setOfflineOnly(e.target.checked)}
                />
                <WifiOff className="h-3.5 w-3.5 text-amber-300" />
                Modalità offline-first (usa inventario, catalogo locale e cache Spellbook)
              </label>
            </div>
          </div>

          {generating && (
            <div className="rounded-xl border border-sky-400/40 bg-slate-900/75 p-4 flex items-center gap-3 text-xs text-sky-100">
              <Loader2 className="h-5 w-5 animate-spin text-amber-300 shrink-0" />
              Analisi inventario reale, calcolo budget, verifica base mana (35–38 terre) e sintesi delle 3 proposte in corso...
            </div>
          )}

          {response && !generating && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 pt-2">
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-[11px] text-slate-400">Non-terre legali utilizzabili</div>
                <div className="text-lg font-semibold text-amber-200">
                  {response.pool_report.legal_usable_nonlands}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-[11px] text-slate-400">Terre legali utilizzabili</div>
                <div className="text-lg font-semibold text-sky-200">
                  {response.pool_report.legal_usable_lands}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-[11px] text-slate-400">Escluse (Colore / Ban / Profilo)</div>
                <div className="text-sm font-semibold text-slate-200">
                  {response.pool_report.excluded_color_identity} CI ·{" "}
                  {response.pool_report.excluded_banned} Ban ·{" "}
                  {response.pool_report.excluded_profile_rules} Profilo
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-[11px] text-slate-400">Escluse (Prestiti / Politica)</div>
                <div className="text-lg font-semibold text-amber-300">
                  {response.pool_report.excluded_unavailable_or_loaned}
                </div>
              </div>
            </div>
          )}

          {response && response.warnings.length > 0 && (
            <div className="space-y-1.5">
              {response.warnings.map((w, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-amber-500/40 bg-amber-950/25 px-3 py-2 text-xs text-amber-200"
                >
                  {w}
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(3)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
            >
              Indietro
            </button>
            <div className="flex flex-wrap gap-2">
              {response && (
                <button
                  type="button"
                  onClick={() => setStep(5)}
                  className="rounded-lg border border-slate-600 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700"
                >
                  Vai alle Proposte ({response.proposals.length})
                </button>
              )}
              <button
                type="button"
                data-forgia-action="generate"
                disabled={generating}
                onClick={() => void handleGenerate()}
                className="rounded-lg border border-amber-400 bg-gradient-to-r from-amber-600/35 to-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-100 hover:from-amber-500/45 hover:to-amber-400/30 inline-flex items-center gap-2"
              >
                <Hammer className="h-4 w-4 text-amber-300" />
                Genera le 3 Proposte Commander
              </button>
            </div>
          </div>
        </section>
      )}

      {/* STEP 5: Generated Proposals (Synergic / Balanced / Original) */}
      {step === 5 && response && activeProposal && (
        <section className="codex-deckle-edge p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[var(--codex-ink-paper)] font-serif">
                Capitolo 5 · Proposte Generate ({response.proposals.length})
              </h3>
              <p className="text-xs text-slate-400">{response.rules_citation}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setStep(6)}
                className="rounded-lg border border-sky-400/50 bg-sky-500/15 px-3 py-1.5 text-xs text-sky-100 hover:bg-sky-500/25 inline-flex items-center gap-1.5"
              >
                <GitCompare className="h-3.5 w-3.5" />
                Confronta varianti
              </button>
              <button
                type="button"
                onClick={() => setStep(7)}
                className="rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs text-amber-100 hover:bg-amber-500/25 inline-flex items-center gap-1.5"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Personalizza lista
              </button>
            </div>
          </div>

          {/* Variant switcher cards */}
          <div className="grid gap-3 md:grid-cols-3">
            {response.proposals.map((prop, idx) => {
              const isSelected = idx === activeProposalIdx;
              return (
                <button
                  key={prop.id}
                  type="button"
                  data-forgia-variant={prop.variant_kind}
                  onClick={() => selectVariant(idx)}
                  className={`rounded-xl border p-3.5 text-left space-y-2 transition-colors ${
                    isSelected
                      ? "border-amber-400 bg-amber-500/15"
                      : "border-slate-700/80 bg-slate-900/65 hover:border-amber-400/45"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-amber-200 uppercase tracking-wide">
                      {prop.variant_label}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium border ${
                        prop.is_complete
                          ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-200"
                          : "border-amber-400/50 bg-amber-500/15 text-amber-200"
                      }`}
                    >
                      {prop.stats.total_cards}/100 carte
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-slate-100">{prop.title}</div>
                  <p className="text-[11px] text-slate-300 line-clamp-2">
                    {prop.differentiation_summary}
                  </p>
                  <div className="flex flex-wrap gap-1.5 text-[10px] text-slate-300">
                    <span className="rounded bg-slate-950 px-1.5 py-0.5 border border-slate-800">
                      CMC {prop.stats.avg_cmc_nonland.toFixed(2)}
                    </span>
                    <span className="rounded bg-slate-950 px-1.5 py-0.5 border border-slate-800">
                      Terre {prop.stats.land_cards}
                    </span>
                    <span className="rounded bg-slate-950 px-1.5 py-0.5 border border-slate-800">
                      Mancanti {prop.stats.missing_cards_count}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Incomplete deck explicit alert */}
          {!activeProposal.is_complete && (
            <div className="rounded-xl border border-amber-400/55 bg-amber-950/35 p-3.5 space-y-1.5">
              <div className="text-xs font-semibold text-amber-200 inline-flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-amber-300" />
                Bozza incompleta · Mancano {activeProposal.missing_slots} slot su 100
              </div>
              <ul className="list-disc pl-5 text-xs text-amber-100/90 space-y-0.5">
                {activeProposal.incompleteness_reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Mode C Missing Cost & Budget Summary */}
          {activeProposal.stats.missing_cards_count > 0 && (
            <div className="rounded-lg border border-sky-400/40 bg-sky-950/25 px-3.5 py-2.5 text-xs text-sky-100 flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <span className="inline-flex items-center gap-1.5 flex-wrap">
                  <Coins className="h-4 w-4 text-sky-300 shrink-0" />
                  Carte/terre da reperire: <strong>{activeProposal.stats.missing_cards_count}</strong> · Spesa stimata
                  EUR (solo mancanti non base):{" "}
                  <strong>{formatEurCents(activeProposal.stats.missing_known_cost_eur_cents)}</strong>{" "}
                  ({activeProposal.stats.missing_priced_entries} voci prezzate
                  {activeProposal.stats.missing_unpriced_entries > 0
                    ? `, ${activeProposal.stats.missing_unpriced_entries} senza prezzo EUR noto`
                    : ""}
                  )
                </span>
                <div className="text-[11px] text-slate-300">
                  {activeProposal.stats.budget_partial_unpriced
                    ? "Budget parziale: alcune carte mancanti non hanno un prezzo EUR verificato (non considerate gratuite)."
                    : activeProposal.stats.budget_limit_eur_cents != null
                      ? `Entro il budget impostato (${formatEurCents(activeProposal.stats.budget_limit_eur_cents)}).`
                      : "Prezzi EUR Scryfall (le carte possedute costano 0,00 €)."}
                  {activeProposal.stats.price_updated_at
                    ? ` · Aggiornato: ${activeProposal.stats.price_updated_at.slice(0, 10)}`
                    : ""}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleOpenWishlistModal()}
                className="rounded border border-sky-400/55 bg-sky-500/20 px-2.5 py-1 text-[11px] font-medium text-sky-100 hover:bg-sky-500/30"
              >
                Invia mancanti a Wishlist...
              </button>
            </div>
          )}

          {/* Illustrated Card Grid / Compact List + Hover Preview + Inspector + Language & Printing */}
          <ForgeProposalCards
            proposal={activeProposal}
            roleFilter={roleFilter}
            setRoleFilter={setRoleFilter}
            availabilityFilter={availabilityFilter}
            setAvailabilityFilter={setAvailabilityFilter}
            roleBuckets={roleBuckets}
            offlineOnly={offlineOnly}
            displayLanguage={displayLanguage}
            setDisplayLanguage={updateDisplayLanguage}
            selectedPrintings={selectedPrintings}
            onSelectPrinting={handleSelectCardPrinting}
            onResetPrinting={handleResetCardPrinting}
          />

          <div className="flex justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(4)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
            >
              Vedi dettagli Pool
            </button>
            <button
              type="button"
              onClick={() => setStep(8)}
              className="rounded-lg border border-amber-400/60 bg-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 inline-flex items-center gap-1.5"
            >
              Vai a Validazione &amp; Grimorio
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* STEP 6: Side-by-Side Comparison */}
      {step === 6 && response && (
        <section className="codex-deckle-edge p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-base font-semibold text-[var(--codex-ink-paper)] font-serif inline-flex items-center gap-2">
              <GitCompare className="h-4 w-4 text-[var(--codex-gold)]" />
              Capitolo 6 · Confronto Side-by-Side delle Varianti
            </h3>
            <button
              type="button"
              onClick={() => setStep(5)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200"
            >
              Torna alla lista
            </button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/90 text-slate-300 border-b border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">Metrica</th>
                  {response.proposals.map((p) => (
                    <th key={p.id} className="py-2.5 px-3 text-amber-100">
                      {p.variant_label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 bg-slate-950/75 text-slate-200">
                <tr>
                  <td className="py-2 px-3 font-medium text-slate-400">Carte totali</td>
                  {response.proposals.map((p) => (
                    <td key={p.id} className="py-2 px-3">
                      {p.stats.total_cards}/100 ({p.is_complete ? "Completa" : "Incompleta"})
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-slate-400">Terre / Non-terre</td>
                  {response.proposals.map((p) => (
                    <td key={p.id} className="py-2 px-3">
                      {p.stats.land_cards} terre · {p.stats.nonland_cards} magie
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-slate-400">CMC medio (non-terre)</td>
                  {response.proposals.map((p) => (
                    <td key={p.id} className="py-2 px-3 font-mono">
                      {p.stats.avg_cmc_nonland.toFixed(2)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-slate-400">Sinergie rilevate</td>
                  {response.proposals.map((p) => (
                    <td key={p.id} className="py-2 px-3">
                      {p.synergies.length}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-slate-400">Game Changers</td>
                  {response.proposals.map((p) => (
                    <td key={p.id} className="py-2 px-3">
                      {p.validation.game_changers_count}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-slate-400">Possedute / Mancanti</td>
                  {response.proposals.map((p) => (
                    <td key={p.id} className="py-2 px-3">
                      {p.stats.owned_cards_count} possedute · {p.stats.missing_cards_count} mancanti
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-slate-400">Esclusività rispetto ad altre varianti</td>
                  {response.proposals.map((p, i) => {
                    const others = new Set(
                      response.proposals
                        .filter((_, j) => j !== i)
                        .flatMap((o) => o.cards.map((c) => c.name.toLowerCase())),
                    );
                    const unique = p.cards.filter(
                      (c) => !c.is_commander && !others.has(c.name.toLowerCase()),
                    );
                    return (
                      <td key={p.id} className="py-2 px-3 text-[11px] text-slate-300">
                        <strong className="text-amber-200">{unique.length}</strong> scelte uniche:{" "}
                        {unique
                          .slice(0, 4)
                          .map((u) => u.name)
                          .join(", ")}
                        {unique.length > 4 ? "…" : ""}
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* STEP 7: Manual Single-Card Edit WITHOUT Regeneration */}
      {step === 7 && activeProposal && (
        <section className="codex-deckle-edge p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-[var(--codex-ink-paper)] font-serif">
                Capitolo 7 · Personalizzazione Manuale Senza Rigenerazione
              </h3>
              <p className="text-xs text-slate-400">
                Sostituisci, aggiungi o rimuovi singole carte: statistiche, curva, sinergie e regole vengono ricalcolate all&apos;istante senza toccare le altre carte.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {evaluatingEdit && <Loader2 className="h-4 w-4 animate-spin text-amber-300" />}
              <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-amber-200">
                Totale: {activeProposal.stats.total_cards}/100
              </span>
            </div>
          </div>

          {/* Search catalog to insert card manually */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                data-forgia-edit-search="true"
                value={addCardQuery}
                onChange={(e) => setAddCardQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSearchReplacementCard();
                }}
                placeholder="Cerca una carta dal catalogo locale da aggiungere alla lista..."
                className="flex-1 min-w-[220px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
              />
              <button
                type="button"
                disabled={searchingAddCard}
                onClick={() => void handleSearchReplacementCard()}
                className="rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs text-amber-100 inline-flex items-center gap-1.5"
              >
                {searchingAddCard ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                Cerca carta
              </button>
            </div>

            {addCardResults.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {addCardResults.map((c) => (
                  <button
                    key={c.canonical_key}
                    type="button"
                    onClick={() => handleAddCardToProposal(c)}
                    className="rounded-md border border-sky-400/45 bg-sky-500/15 px-2.5 py-1 text-[11px] text-sky-100 hover:bg-sky-500/25 inline-flex items-center gap-1"
                  >
                    <Plus className="h-3 w-3" />
                    {c.name} ({c.cmc ?? 0})
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="max-h-[420px] overflow-y-auto rounded-xl border border-slate-800 divide-y divide-slate-800/70">
            {activeProposal.cards.map((c) => (
              <div
                key={`edit-${c.name}`}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-950/75 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-medium text-slate-100">{c.name}</span>{" "}
                  <span className="text-slate-400">· {c.role_bucket}</span>
                  {c.is_commander && (
                    <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-200">
                      Comandante
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={`Riduci ${c.name}`}
                    disabled={c.is_commander || evaluatingEdit}
                    onClick={() => handleAdjustCardQty(c.name, -1)}
                    className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-300 hover:border-rose-400/60 disabled:opacity-40"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="w-6 text-center font-mono text-amber-200">{c.quantity}</span>
                  <button
                    type="button"
                    aria-label={`Aumenta ${c.name}`}
                    disabled={c.is_commander || evaluatingEdit}
                    onClick={() => handleAdjustCardQty(c.name, 1)}
                    className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-300 hover:border-emerald-400/60 disabled:opacity-40"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                  {!c.is_commander && (
                    <button
                      type="button"
                      aria-label={`Rimuovi ${c.name}`}
                      disabled={evaluatingEdit}
                      onClick={() => handleAdjustCardQty(c.name, -c.quantity)}
                      className="rounded border border-slate-700 bg-slate-900 p-1 text-rose-300 hover:border-rose-400/60"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-between">
            <button
              type="button"
              onClick={() => setEditedProposal(null)}
              disabled={!editedProposal}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 disabled:opacity-40 inline-flex items-center gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Ripristina variante originale
            </button>
            <button
              type="button"
              onClick={() => setStep(8)}
              className="rounded-lg border border-amber-400/60 bg-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 inline-flex items-center gap-1.5"
            >
              Procedi a Validazione &amp; Grimorio
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* STEP 8: Validation Report & Grimorio Linkage */}
      {step === 8 && activeProposal && (
        <section className="codex-deckle-edge p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[var(--codex-ink-paper)] font-serif">
                Capitolo 8 · Validazione Finale &amp; Sinergie nel Grimorio
              </h3>
              <p className="text-xs text-slate-400">
                Distinzione esplicita tra regole ufficiali Commander, profilo Bracket/gruppo ed elementi non verificabili offline.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                data-forgia-action="analyze-in-grimorio"
                onClick={() =>
                  onAnalyzeInGrimorio(
                    activeProposal.commanders,
                    activeProposal.cards.map((c) => c.name),
                  )
                }
                className="rounded-lg border border-amber-400 bg-amber-500/20 px-3.5 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 inline-flex items-center gap-1.5"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                Analizza nel Grimorio
              </button>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <div
              className={`rounded-xl border p-3.5 space-y-1.5 ${
                activeProposal.validation.is_commander_legal
                  ? "border-emerald-500/45 bg-emerald-950/20"
                  : "border-rose-500/45 bg-rose-950/25"
              }`}
            >
              <div className="text-xs font-semibold inline-flex items-center gap-1.5 text-slate-100">
                <ShieldCheck className="h-4 w-4 text-emerald-300" />
                Regole Ufficiali Commander
              </div>
              <div className="text-[11px] text-slate-300">
                {activeProposal.validation.is_commander_legal
                  ? `Conforme (${activeProposal.validation.deck_size}/100 carte · Identità ${
                      activeProposal.validation.color_identity.join("") || "Incolore"
                    })`
                  : `${activeProposal.validation.official_errors.length} violazioni rilevate`}
              </div>
              {activeProposal.validation.official_errors.map((e, i) => (
                <div key={i} className="text-[11px] text-rose-200">
                  • {e}
                </div>
              ))}
            </div>

            <div
              className={`rounded-xl border p-3.5 space-y-1.5 ${
                activeProposal.validation.meets_house_profile
                  ? "border-sky-500/45 bg-sky-950/20"
                  : "border-amber-500/50 bg-amber-950/25"
              }`}
            >
              <div className="text-xs font-semibold inline-flex items-center gap-1.5 text-slate-100">
                <ShieldAlert className="h-4 w-4 text-sky-300" />
                Profilo: {activeProposal.profile_name}
              </div>
              <div className="text-[11px] text-slate-300">
                Bracket stimato: {activeProposal.validation.estimated_bracket} · Game Changers:{" "}
                {activeProposal.validation.game_changers_count}
              </div>
              {activeProposal.validation.house_rule_violations.map((v, i) => (
                <div key={i} className="text-[11px] text-amber-200">
                  • {v}
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-slate-700/80 bg-slate-900/70 p-3.5 space-y-1.5">
              <div className="text-xs font-semibold inline-flex items-center gap-1.5 text-slate-100">
                <AlertTriangle className="h-4 w-4 text-amber-300" />
                Avvisi statici / Verifica umana (Rule 0)
              </div>
              {activeProposal.static_unverified_notices.length === 0 &&
              activeProposal.validation.unverified.length === 0 ? (
                <div className="text-[11px] text-slate-400">
                  Nessuna condizione manuale in sospeso per questo profilo.
                </div>
              ) : (
                <>
                  {activeProposal.static_unverified_notices.map((n, i) => (
                    <div key={`st-${i}`} className="text-[11px] text-amber-200/90">
                      • {n}
                    </div>
                  ))}
                  {activeProposal.validation.unverified.slice(0, 4).map((u, i) => (
                    <div key={`unv-${i}`} className="text-[11px] text-slate-400">
                      • {u}
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>

          {/* Synergy summary */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-2">
            <div className="text-xs font-semibold text-amber-100">
              Sinergie individuate nella lista ({activeProposal.synergies.length})
            </div>
            {activeProposal.synergies.length === 0 ? (
              <p className="text-xs text-slate-400">
                Nessuna combo documentata nella cache offline su questa selezione. Apri nel Grimorio per esplorare ulteriori interazioni.
              </p>
            ) : (
              <div className="grid gap-2 md:grid-cols-2">
                {activeProposal.synergies.slice(0, 6).map((syn) => (
                  <div
                    key={syn.id}
                    className="rounded-lg border border-slate-800 bg-slate-950/85 p-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-100">{syn.title}</span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-200">
                        {syn.verification_label}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {syn.effects.slice(0, 2).join(" · ") || syn.notes}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setStep(9)}
              className="rounded-lg border border-amber-400/60 bg-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 inline-flex items-center gap-1.5"
            >
              Continua: Salva Bozza in Mazzi
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* STEP 9: Save Draft Deck & Optional Mode B Wishlist Transfer */}
      {step === 9 && activeProposal && (
        <section className="codex-deckle-edge p-4 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-[var(--codex-ink-paper)] font-serif">
              Capitolo 9 · Salva come Nuovo Mazzo Bozza
            </h3>
            <p className="text-xs text-slate-400">
              Il salvataggio crea esclusivamente una nuova bozza nella sezione Mazzi, lasciando intatti inventario fisico, prestiti, assegnazioni e mazzi esistenti.
            </p>
          </div>

          <div className="grid gap-3 md:grid-cols-[1fr_auto] items-end">
            <label className="text-xs text-slate-300 space-y-1">
              <span>Nome del nuovo mazzo bozza</span>
              <input
                type="text"
                data-forgia-draft-name="true"
                value={draftDeckName}
                onChange={(e) => setDraftDeckName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              />
            </label>
            <button
              type="button"
              data-forgia-action="save-draft"
              disabled={savingDeck}
              onClick={() => void handleSaveDraftDeck()}
              className="rounded-lg border border-emerald-400/60 bg-emerald-500/20 px-4 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/30 inline-flex items-center gap-2"
            >
              {savingDeck ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Salva nuovo mazzo bozza
            </button>
          </div>

          {savedDeckNotice && (
            <div className="rounded-xl border border-emerald-500/50 bg-emerald-950/30 px-4 py-3 text-xs text-emerald-100 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0" />
                {savedDeckNotice}
              </span>
              <button
                type="button"
                data-forgia-action="open-mazzi"
                onClick={() => onNavigateToDecks(savedDeckId ?? undefined)}
                className="rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-3 py-1 text-xs font-medium text-emerald-100 hover:bg-emerald-500/30"
              >
                Apri Mazzi
              </button>
            </div>
          )}

          {missingProposalCards.length > 0 && (
            <div className="rounded-xl border border-sky-400/45 bg-slate-900/75 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-sky-100 inline-flex items-center gap-1.5">
                  <ShoppingCart className="h-4 w-4 text-sky-300" />
                  Carte mancanti dall&apos;inventario ({missingProposalCards.length} voci)
                </div>
                <p className="text-xs text-slate-300">
                  Puoi aggiungere solo le carte mancanti alla Wishlist previa conferma esplicita (nessuna scrittura automatica).
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleOpenWishlistModal()}
                className="rounded-lg border border-sky-400/60 bg-sky-500/20 px-3.5 py-2 text-xs font-semibold text-sky-100 hover:bg-sky-500/30 inline-flex items-center gap-1.5"
              >
                <Bookmark className="h-3.5 w-3.5" />
                Esporta mancanti in Wishlist...
              </button>
            </div>
          )}

          {wishlistNotice && (
            <div className="rounded-xl border border-sky-400/50 bg-sky-950/30 px-4 py-3 text-xs text-sky-100 flex flex-wrap items-center justify-between gap-2">
              <span>{wishlistNotice}</span>
              <button
                type="button"
                onClick={onNavigateToWishlist}
                className="rounded-lg border border-sky-400/50 bg-sky-500/20 px-3 py-1 text-xs font-medium text-sky-100"
              >
                Apri Wishlist
              </button>
            </div>
          )}
        </section>
      )}

      {/* Explicit Confirmation Modal for Sending Missing Cards to Wishlist */}
      {showWishlistModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-amber-400/55 bg-slate-950 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-amber-100 inline-flex items-center gap-2">
                <Layers className="h-4 w-4 text-amber-300" />
                Conferma aggiunta carte mancanti alla Wishlist
              </h4>
              <button
                type="button"
                onClick={() => setShowWishlistModal(false)}
                className="text-slate-400 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-300">
              Stai per aggiungere <strong>{missingProposalCards.length}</strong> carte mancanti (
              {activeProposal?.stats.missing_cards_count ?? 0} copie totali) alla Wishlist selezionata.
            </p>

            {wishlists.length > 0 && (
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Wishlist di destinazione</span>
                <select
                  value={selectedWishlistId}
                  onChange={(e) => setSelectedWishlistId(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                >
                  {wishlists.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-800 divide-y divide-slate-800 text-xs">
              {missingProposalCards.map((c) => (
                <div key={c.name} className="flex items-center justify-between px-3 py-1.5">
                  <span className="text-slate-200">
                    {c.missing_quantity}× {c.name}
                  </span>
                  <span className="font-mono text-slate-400">
                    {c.price_eur_cents != null ? formatEurCents(c.price_eur_cents) : "Prezzo n/d"}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowWishlistModal(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={wishlistTransferring}
                onClick={() => void handleConfirmSendMissingToWishlist()}
                className="rounded-lg border border-sky-400/60 bg-sky-500/20 px-4 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-500/30 inline-flex items-center gap-1.5"
              >
                {wishlistTransferring && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Conferma aggiunta in Wishlist
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
