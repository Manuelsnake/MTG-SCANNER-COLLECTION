import { memo, useState, useEffect, type DragEvent as ReactDragEvent } from "react";
import { Layers, Link2, Sparkles, Ban, ChevronDown, ChevronRight } from "lucide-react";

export interface StackItemData {
  id: string;
  actor: string;
  name: string;
  type?: string;
  target?: string;
  imageUrl?: string | null;
}

interface PilaPanelProps {
  stack: StackItemData[];
  dragOverZone?: string | null;
  isResolving?: boolean;
  onItemClick?: (item: StackItemData) => void;
  onDragOver?: (e: ReactDragEvent<HTMLElement>, zoneKey: string) => void;
  onDrop?: (e: ReactDragEvent<HTMLElement>, zoneKey: string) => void;
  onResolve?: () => void;
  onCounter?: () => void;
  tr?: (itStr: string, enStr: string) => string;
}

export const PilaPanel = memo(function PilaPanel({
  stack,
  dragOverZone,
  isResolving = false,
  onItemClick,
  onDragOver,
  onDrop,
  onResolve,
  onCounter,
  tr = (itStr: string) => itStr,
}: PilaPanelProps) {
  const [isCollapsed, setIsCollapsed] = useState(() => stack.length === 0);
  const isDragOver = dragOverZone === "stack";

  useEffect(() => {
    if (stack.length > 0) {
      setIsCollapsed(false);
    }
  }, [stack.length]);

  return (
    <aside
      className={`c2d-panel c2d-panel-stack ${isCollapsed ? "c2d-panel-collapsed" : ""} ${
        isDragOver ? "c2d-panel-drag-over" : ""
      }`}
      aria-label="Pannello Pila"
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        onDragOver?.(e, "stack");
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onDrop?.(e, "stack");
      }}
    >
      <div
        className="c2d-panel-header cursor-pointer select-none"
        onClick={() => setIsCollapsed((prev) => !prev)}
        title={isCollapsed ? "Espandi Pila" : "Comprimi Pila"}
      >
        <div className="flex items-center gap-2">
          <Layers size={15} className="text-amber-400" />
          <span className="c2d-panel-title">Pila</span>
          {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        </div>
        <span
          className={`c2d-stack-count-badge ${
            stack.length > 0 ? "c2d-stack-count-active" : ""
          }`}
        >
          {stack.length}
        </span>
      </div>

      {!isCollapsed && (
        <div className="c2d-panel-content c2d-stack-list">
          {isResolving && stack.length > 0 && (
            <div className="c2d-stack-resolve-bar">
              <button
                type="button"
                className="c2d-stack-resolve-btn"
                onClick={onResolve}
                title={tr("Risolvi l'elemento in cima alla pila (CR 117.4)", "Resolve top of stack (CR 117.4)")}
              >
                <Sparkles size={12} className="text-emerald-300" />
                <span>{tr("Risolvi in cima", "Resolve top")}</span>
              </button>
              <button
                type="button"
                className="c2d-stack-counter-btn"
                onClick={onCounter}
                title={tr("Neutralizza l'elemento in cima alla pila", "Counter top of stack")}
              >
                <Ban size={12} className="text-rose-300" />
                <span>{tr("Neutralizza", "Counter")}</span>
              </button>
            </div>
          )}
          {stack.length > 0 ? (
            stack.map((item, index) => (
              <div
                key={item.id || index}
                className="c2d-stack-card-entry"
                onClick={() => onItemClick?.(item)}
                title={`${item.name}${item.target ? ` -> ${item.target}` : ""}`}
              >
                {/* Thumbnail */}
                <div className="c2d-stack-thumb-box">
                  {item.imageUrl ? (
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      className="c2d-stack-thumb-img"
                      crossOrigin="anonymous"
                    />
                  ) : (
                    <div className="c2d-stack-thumb-fallback">
                      <Sparkles size={14} className="text-amber-300" />
                    </div>
                  )}
                </div>

                {/* Info */}
                <div className="c2d-stack-info">
                  <span className="c2d-stack-name">{item.name}</span>
                  <span className="c2d-stack-type">{item.type || "Magia / Abilità"}</span>
                </div>

                {/* Target Indicator */}
                {item.target && (
                  <div className="c2d-stack-target-icon" title={`Bersaglio: ${item.target}`}>
                    <Link2 size={12} className="text-amber-400" />
                  </div>
                )}
              </div>
            ))
          ) : (
            <div className="c2d-stack-empty">
              <span className="text-xs text-amber-200/50">
                {isDragOver ? "Rilascia per lanciare in Pila" : "Pila vuota"}
              </span>
            </div>
          )}
        </div>
      )}
    </aside>
  );
});
