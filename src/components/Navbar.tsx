import {
  Bookmark, Bot, Boxes, Camera, Compass, Database, FlaskConical, GalleryVerticalEnd,
  Layers, LayoutDashboard, Library, Settings, Swords,
} from "lucide-react";
import type { ActiveTab, DatabaseInfo } from "../types";
import { useI18n } from "../i18n";

interface NavbarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  dbInfo: DatabaseInfo | null;
  onRefresh: () => void;
}

export function Navbar({ activeTab, setActiveTab, dbInfo, onRefresh }: NavbarProps) {
  const { language, setLanguage, t } = useI18n();
  const italian = language === "it";
  const groups = [
    { name: italian ? "Spazio di lavoro" : "Workspace", pages: [
      { id: "dashboard", label: t("nav.dashboard"), icon: LayoutDashboard },
      { id: "scanner", label: t("nav.scanner"), icon: Camera },
      { id: "inventory", label: t("nav.inventory"), icon: Layers },
      { id: "decks", label: italian ? "Mazzi" : "Decks", icon: GalleryVerticalEnd },
      { id: "duels", label: italian ? "Duelli" : "Duels", icon: Swords },
    ] },
    { name: italian ? "Archivio e ricerca" : "Archive & discovery", pages: [
      { id: "collections", label: t("nav.collections"), icon: Library },
      { id: "storage", label: t("nav.storage"), icon: Boxes },
      { id: "sets", label: t("nav.sets"), icon: Compass },
      { id: "wishlist", label: t("nav.wishlist"), icon: Bookmark },
    ] },
    { name: italian ? "Strumenti" : "Tools", pages: [
      { id: "labs", label: italian ? "Laboratori" : "Labs", icon: FlaskConical },
      { id: "assistant", label: italian ? "Assistente" : "Assistant", icon: Bot },
      { id: "settings", label: t("nav.settings"), icon: Settings },
    ] },
  ] as const;

  return <header className="manateca-navbar">
    <button type="button" className="workspace-brand" aria-label={t("common.appName")} onClick={() => setActiveTab("dashboard")}>
      <img src="/manateca-icon.png" alt="" width={42} height={42} />
      <span className="workspace-nav-text">
        <b>ManaTeca</b>
        <small>Scry &amp; Tell</small>
      </span>
    </button>
    <nav className="workspace-navigation" aria-label={italian ? "Navigazione principale" : "Main navigation"}>
      {groups.map(({ name, pages }) => <div className="workspace-nav-group" key={name}>
        <p className="workspace-nav-text">{name}</p>
        {pages.map(({ id, label, icon: Icon }) => {
          const current = activeTab === id || (id === "storage" && activeTab === "locations");
          return <button type="button" key={id} aria-label={label} title={label} aria-current={current ? "page" : undefined}
            onClick={() => setActiveTab(id)} className="workspace-nav-link">
            <Icon size={18} aria-hidden="true" /><span className="workspace-nav-text">{label}</span>
          </button>;
        })}
      </div>)}
    </nav>
    <div className="workspace-sidebar-footer">
      <button type="button" onClick={onRefresh} aria-label={dbInfo ? t("nav.databaseConnected", { version: dbInfo.schema_version }) : t("nav.databaseConnecting")}
        title={dbInfo?.path || t("common.loading")} className="workspace-database">
        <Database size={15} aria-hidden="true" />
        <span className="workspace-nav-text">{dbInfo ? t("nav.databaseConnected", { version: dbInfo.schema_version }) : t("nav.databaseConnecting")}</span>
        <span className={dbInfo ? "workspace-status is-ready" : "workspace-status"} />
      </button>
      <div className="workspace-language" role="group" aria-label={italian ? "Lingua" : "Language"}>
        <button type="button" onClick={() => setLanguage("it")} aria-pressed={italian} title="Italiano">IT</button>
        <button type="button" onClick={() => setLanguage("en")} aria-pressed={!italian} title="English">EN</button>
      </div>
    </div>
  </header>;
}
