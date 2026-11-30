import { lazy, Suspense, useState } from "react";
import { ArrowRight, BookOpen, Bookmark, Bot, Boxes, Camera, Compass, GalleryVerticalEnd, Layers, Library, Search, Sparkles, Swords } from "lucide-react";
import { CardImage } from "../components/CardImage";
import { ScryOfTheDay } from "../components/ScryOfTheDay";
import { RediscoverCard } from "../components/RediscoverCard";
import { useI18n } from "../i18n";
import type { ActiveTab, DatabaseInfo, InventoryItemDetail } from "../types";

const ImageZoomModal = lazy(() => import("../components/ImageZoomModal").then((module) => ({ default: module.ImageZoomModal })));

interface DashboardProps {
  dbInfo: DatabaseInfo | null;
  inventory: InventoryItemDetail[];
  setActiveTab: (tab: ActiveTab) => void;
  onOpenScryfallSearch: () => void;
  onOpenCreateCollection: () => void;
}

export function Dashboard({ dbInfo, inventory, setActiveTab, onOpenScryfallSearch, onOpenCreateCollection }: DashboardProps) {
  const { t, formatNumber, formatDate, language } = useI18n();
  const italian = language === "it";
  const [selected, setSelected] = useState<InventoryItemDetail | null>(null);
  const recent = inventory.slice(0, 6);
  const featured = recent.find((item) => item.image_art_crop || item.image_url);
  const stats = [
    { label: t("dashboard.totalCards"), value: dbInfo?.total_card_quantity, tab: "inventory" },
    { label: t("dashboard.uniquePrintings"), value: dbInfo?.printings_count, tab: "inventory" },
    { label: t("dashboard.canonicalCards"), value: dbInfo?.cards_count, tab: "inventory" },
    { label: t("dashboard.collections"), value: dbInfo?.collections_count, tab: "collections" },
    { label: t("dashboard.storage"), value: dbInfo?.locations_count, tab: "storage" },
  ] as const;
  const shortcuts = [
    { label: t("nav.storage"), description: italian ? "Scatole, raccoglitori e copie assegnate" : "Boxes, binders and allocated copies", icon: Boxes, run: () => setActiveTab("storage") },
    { label: italian ? "Mazzi" : "Decks", description: italian ? "Liste, stampe e carte mancanti" : "Lists, printings and missing cards", icon: Layers, run: () => setActiveTab("decks") },
    { label: t("nav.sets"), description: italian ? "Sfoglia le espansioni di Magic" : "Browse Magic expansions", icon: Compass, run: () => setActiveTab("sets") },
    { label: t("dashboard.newCollection"), description: italian ? "Raggruppa le carte che possiedi" : "Group the cards you own", icon: Library, run: onOpenCreateCollection },
  ];
  const hubTiles = [
    { id: "duels" as const, label: italian ? "Duelli" : "Duels", description: italian ? "Gioca Commander e multigiocatore" : "Play Commander and multiplayer", icon: Swords },
    { id: "decks" as const, label: italian ? "Mazzi" : "Decks", description: italian ? "Crea e gestisci le tue liste" : "Create and manage decklists", icon: GalleryVerticalEnd },
    { id: "inventory" as const, label: t("nav.inventory"), description: italian ? "Esplora la tua collezione" : "Browse your card collection", icon: Layers },
    { id: "assistant" as const, label: italian ? "Assistente" : "Assistant", description: italian ? "Analizza, confronta e cerca carte" : "Analyze, compare and search cards", icon: Bot },
    { id: "sets" as const, label: t("nav.sets"), description: italian ? "Sfoglia tutte le espansioni" : "Explore all expansions", icon: Compass },
    { id: "wishlist" as const, label: t("nav.wishlist"), description: italian ? "Tieni traccia delle carte desiderate" : "Track your wanted cards", icon: Bookmark },
  ];
  return <div className="dashboard-workspace">
    <section className="dashboard-hero">
      <div className="dashboard-hero-copy">
        <p className="workspace-kicker"><Sparkles size={14} /> {italian ? "Scry & Tell · Cittadella di ManaTeca" : "Scry & Tell · The ManaTeca Citadel"}</p>
        <h1>{italian ? "Benvenuto in ManaTeca" : "Welcome to ManaTeca"}</h1>
        <p>{italian
          ? "Gestisci la tua collezione, costruisci mazzi Commander e sfida avversari o bot in un tavolo dark fantasy curato nei dettagli."
          : "Manage your collection, build Commander decks and battle opponents or bots in a refined dark fantasy table."}</p>
        <div className="workspace-actions">
          <button className="workspace-button is-primary" type="button" onClick={onOpenScryfallSearch}><Search size={18} /> {t("dashboard.searchScryfall")}</button>
          <button className="workspace-button" type="button" onClick={() => setActiveTab("scanner")}><Camera size={18} /> {italian ? "Apri scansione" : "Open scanning"}</button>
        </div>
      </div>
      <div className="dashboard-hero-stage">
        {featured ? <button className="dashboard-featured" type="button" onClick={() => setSelected(featured)}
          aria-label={(italian ? "Dettagli di " : "Details for ") + (featured.printed_name || featured.card_name)}>
          <CardImage scryfallId={featured.scryfall_id} remoteUrl={featured.image_art_crop || featured.image_url}
            size={featured.image_art_crop ? "art_crop" : "normal"} fit="cover" alt={featured.printed_name || featured.card_name}
            className="dashboard-featured-image" />
          <span className="dashboard-art-caption">
            <small>{featured.set_name || featured.set_code.toUpperCase()}</small>
            <strong>{featured.printed_name || featured.card_name}</strong>
          </span>
        </button> : <div className="dashboard-archive-mark" aria-hidden="true"><BookOpen size={82} strokeWidth={1.1} /></div>}
      </div>
    </section>

    <section aria-label={italian ? "Accesso rapido" : "Quick navigation"} className="mana-hub-grid">
      {hubTiles.map(({ id, label, description, icon: Icon }) => (
        <button key={id} type="button" className="mana-hub-card" onClick={() => setActiveTab(id)}>
          <span className="mana-hub-icon" aria-hidden="true"><Icon size={22} /></span>
          <span className="mana-hub-copy">
            <strong>{label}</strong>
            <small>{description}</small>
          </span>
          <ArrowRight size={17} className="mana-hub-arrow" aria-hidden="true" />
        </button>
      ))}
    </section>

    <dl className="workspace-metrics dashboard-metrics">
      {stats.map(({ label, value, tab }) => <div key={label}>
        <dt>{label}</dt>
        <dd><button type="button" className="tabular-nums" onClick={() => setActiveTab(tab)}>{formatNumber(value ?? 0)}</button></dd>
      </div>)}
    </dl>

    <div className="dashboard-lower">
      <section className="workspace-panel dashboard-ledger">
        <header className="workspace-section-header">
          <div><p className="workspace-kicker">{italian ? "Registro" : "Ledger"}</p><h2>{t("dashboard.recentCards")}</h2></div>
          <button type="button" className="workspace-text-button" onClick={() => setActiveTab("inventory")}>{t("dashboard.viewFullInventory")} <ArrowRight size={16} /></button>
        </header>
        {recent.length ? <ul>{recent.map((item) => <li key={item.id}>
          <button type="button" className="dashboard-ledger-row" onClick={() => setSelected(item)}>
            <CardImage scryfallId={item.scryfall_id} remoteUrl={item.image_small || item.image_url} size="small"
              alt="" className="h-12 w-[2.15rem] shrink-0" />
            <span className="min-w-0"><strong>{item.printed_name || item.card_name}</strong><small>{item.set_code.toUpperCase()} #{item.collector_number} · {item.condition} · {item.finish}</small></span>
            <span className="dashboard-entry-meta"><small>{item.created_at ? formatDate(item.created_at) : ""}</small><b className="tabular-nums">{item.quantity}×</b></span>
          </button>
        </li>)}</ul> : <div className="workspace-empty"><Layers size={30} /><p>{t("dashboard.noCardsYet")}</p><small>{t("dashboard.noCardsYetDesc")}</small></div>}
      </section>
      <div className="dashboard-side">
        <section className="workspace-panel">
          <header className="workspace-section-header"><div><p className="workspace-kicker">{italian ? "Percorsi" : "Shortcuts"}</p>
            <h2>{italian ? "Dove vuoi andare?" : "Where to next?"}</h2></div></header>
          <ul>{shortcuts.map(({ icon: Icon, label, description, run }) => <li key={label}>
            <button type="button" className="dashboard-shortcut" onClick={run}><Icon size={19} />
              <span><strong>{label}</strong><small>{description}</small></span><ArrowRight size={16} />
            </button>
          </li>)}</ul>
        </section>
        <details className="workspace-disclosure">
          <summary>{italian ? "Stato delle funzionalità" : "Feature status"}</summary>
          <dl className="mt-3 space-y-2 text-sm text-slate-300">
            <div><dt className="text-emerald-400 font-medium">{italian ? "Disponibile" : "Available"}</dt><dd>{italian ? "Scansione Turbo e WIA, importazione immagini, inventario, wishlist e libreria." : "Turbo and WIA capture, image import, inventory, wishlists and storage."}</dd></div>
            <div><dt className="text-amber-400 font-medium">{italian ? "In evoluzione" : "In progress"}</dt><dd>{italian ? "Assistente locale e strumenti per i mazzi." : "Local assistant and deck-building tools."}</dd></div>
            <div><dt className="text-slate-400 font-medium">{italian ? "Futuro" : "Future"}</dt><dd>{italian ? "Copertine personalizzate per i contenitori." : "Custom storage covers."}</dd></div>
          </dl>
        </details>
      </div>
    </div>

    <div className="dashboard-discovery-row">
      <ScryOfTheDay language={language} />
      <RediscoverCard inventory={inventory} language={language} onSelect={(item) => setSelected(item)} />
    </div>

    {selected && <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
      <ImageZoomModal isOpen onClose={() => setSelected(null)} inventoryItem={selected} cardName={selected.card_name}
        printedName={selected.printed_name} setCode={selected.set_code} setName={selected.set_name}
        collectorNumber={selected.collector_number} lang={selected.language} scryfallId={selected.scryfall_id}
        imageUrl={selected.image_url} cardFaces={selected.card_faces} />
    </Suspense>}
  </div>;
}
