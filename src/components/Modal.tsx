import React, { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { useI18n } from "../i18n";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  maxWidth = "max-w-lg",
}) => {
  const { t } = useI18n();
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (dialogs.item(dialogs.length - 1) === dialog.current) {
        e.stopImmediatePropagation();
        onClose();
      }
    };
    if (isOpen) {
      window.addEventListener("keydown", handleKeyDown, true);
    }
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="workspace-overlay fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`workspace-dialog w-full ${maxWidth} flex max-h-[93dvh] flex-col overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="workspace-dialog-header flex items-center justify-between gap-3 px-5 py-3.5">
          <h3 className="min-w-0 truncate">{title}</h3>
          <button
            onClick={onClose}
            aria-label={t("common.close")}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="workspace-dialog-body flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden px-5 py-4">{children}</div>
      </div>
    </div>
  );
};
