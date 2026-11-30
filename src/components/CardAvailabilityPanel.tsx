import React, { useEffect, useState, useCallback } from "react";
import {
  CheckCircle2,
  AlertCircle,
  Clock,
  User,
  Folder,
  Plus,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  History,
  ShieldAlert,
} from "lucide-react";
import { api } from "../services/api";
import { useI18n } from "../i18n";
import type {
  CardAvailabilityDetail,
  CardAssignment,
  CreateAssignmentInput,
  ReturnAssignmentInput,
} from "../types";

interface CardAvailabilityPanelProps {
  inventoryItemId?: string;
  scryfallId?: string;
  onAvailabilityChange?: () => void;
  className?: string;
}

export const CardAvailabilityPanel: React.FC<CardAvailabilityPanelProps> = ({
  inventoryItemId,
  scryfallId,
  onAvailabilityChange,
  className = "",
}) => {
  const { language } = useI18n();
  const isIt = language === "it";

  const [detail, setDetail] = useState<CardAvailabilityDetail | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Form states
  const [isAssigning, setIsAssigning] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [assignForm, setAssignForm] = useState<{
    quantity: number;
    recipient: string;
    destination: string;
    assignmentType: "loan" | "personal";
    notes: string;
  }>({
    quantity: 1,
    recipient: "",
    destination: "",
    assignmentType: "loan",
    notes: "",
  });

  // Return state
  const [returningAssignment, setReturningAssignment] = useState<CardAssignment | null>(null);
  const [returnQuantity, setReturnQuantity] = useState<number>(1);
  const [returnNotes, setReturnNotes] = useState<string>("");

  // History collapse
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);

  const loadAvailability = useCallback(async () => {
    if (!inventoryItemId && !scryfallId) return;
    try {
      setLoading(true);
      setError(null);
      let data: CardAvailabilityDetail | null = null;
      if (inventoryItemId) {
        data = await api.getCardAvailability(inventoryItemId);
      } else if (scryfallId) {
        data = await api.getAvailabilityByScryfallId(scryfallId);
      }
      setDetail(data);
    } catch (err: any) {
      console.error("Failed to load card availability:", err);
      setError(typeof err === "string" ? err : err?.message || "Errore nel caricamento disponibilità");
    } finally {
      setLoading(false);
    }
  }, [inventoryItemId, scryfallId]);

  useEffect(() => {
    loadAvailability();
  }, [loadAvailability]);

  const handleOpenAssign = () => {
    if (!detail) return;
    setAssignForm({
      quantity: Math.min(1, detail.available_quantity),
      recipient: "",
      destination: "",
      assignmentType: "loan",
      notes: "",
    });
    setIsAssigning(true);
    setReturningAssignment(null);
  };

  const handleConfirmAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;

    if (assignForm.quantity <= 0) {
      setError(isIt ? "La quantità deve essere almeno 1" : "Quantity must be at least 1");
      return;
    }
    if (assignForm.quantity > detail.available_quantity) {
      setError(
        isIt
          ? `Non puoi assegnare più di ${detail.available_quantity} copie disponibili`
          : `Cannot assign more than ${detail.available_quantity} available copies`
      );
      return;
    }
    if (!assignForm.recipient.trim()) {
      setError(isIt ? "Inserisci il nome del destinatario" : "Please enter a recipient name");
      return;
    }

    try {
      setSubmitting(true);
      setError(null);
      const input: CreateAssignmentInput = {
        inventory_item_id: detail?.inventory_item_id || inventoryItemId || "",
        quantity: assignForm.quantity,
        recipient: assignForm.recipient.trim(),
        destination: assignForm.destination.trim() ? assignForm.destination.trim() : null,
        assignment_type: assignForm.assignmentType,
        notes: assignForm.notes.trim() ? assignForm.notes.trim() : null,
      };

      const updated = await api.createCardAssignment(input);
      setDetail(updated);
      setIsAssigning(false);
      onAvailabilityChange?.();
    } catch (err: any) {
      console.error("Failed to assign copies:", err);
      setError(typeof err === "string" ? err : err?.message || "Errore durante l'assegnazione");
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenReturn = (assignment: CardAssignment) => {
    setReturningAssignment(assignment);
    setReturnQuantity(assignment.active_quantity);
    setReturnNotes("");
    setIsAssigning(false);
  };

  const handleConfirmReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returningAssignment) return;

    if (returnQuantity <= 0 || returnQuantity > returningAssignment.active_quantity) {
      setError(
        isIt
          ? `Quantità da restituire non valida (1 - ${returningAssignment.active_quantity})`
          : `Invalid return quantity (1 - ${returningAssignment.active_quantity})`
      );
      return;
    }

    try {
      setSubmitting(true);
      setError(null);
      const input: ReturnAssignmentInput = {
        assignment_id: returningAssignment.id,
        quantity: returnQuantity,
        notes: returnNotes.trim() ? returnNotes.trim() : null,
      };

      const updated = await api.returnCardAssignment(input);
      setDetail(updated);
      setReturningAssignment(null);
      onAvailabilityChange?.();
    } catch (err: any) {
      console.error("Failed to return copies:", err);
      setError(typeof err === "string" ? err : err?.message || "Errore durante la restituzione");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !detail) {
    return (
      <div className={`mt-3 p-3 rounded-xl border border-slate-800 bg-slate-900/60 text-slate-400 text-xs flex items-center justify-center gap-2 ${className}`}>
        <div className="w-3.5 h-3.5 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
        {isIt ? "Verifica disponibilità..." : "Checking availability..."}
      </div>
    );
  }

  if (!detail) {
    if (error) {
      return (
        <div className={`mt-3 p-3 rounded-xl border border-amber-800/40 bg-amber-950/20 text-amber-300 text-xs flex items-center gap-2 ${className}`}>
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
          <span className="text-[11px] leading-tight">
            {isIt
              ? `Disponibilità e prestiti: ${error.includes("no such table") ? "richiede migrazione v13" : error}`
              : `Availability & loans: ${error}`}
          </span>
        </div>
      );
    }
    return null;
  }

  const { total_quantity, available_quantity, assigned_quantity, active_assignments, history } = detail;

  // Badge styling based on availability
  const isAllAvailable = available_quantity === total_quantity && total_quantity > 0;
  const isPartiallyAvailable = available_quantity > 0 && available_quantity < total_quantity;
  const isNoneAvailable = available_quantity === 0 && total_quantity > 0;

  const badgeBg = isAllAvailable
    ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
    : isPartiallyAvailable
    ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
    : isNoneAvailable
    ? "bg-rose-500/15 border-rose-500/40 text-rose-300"
    : "bg-slate-700/30 border-slate-700 text-slate-300";

  return (
    <div className={`mt-3 w-full rounded-xl border border-slate-800 bg-slate-950/80 p-3.5 shadow-lg backdrop-blur text-xs ${className}`}>
      {/* Header: Availability Badge & Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800/80">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${badgeBg}`}
          >
            {isAllAvailable ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            ) : isPartiallyAvailable ? (
              <Clock className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
            )}
            <span>
              {available_quantity}/{total_quantity} {isIt ? "disponibili" : "available"}
            </span>
          </span>

          {assigned_quantity > 0 && (
            <span className="text-[11px] text-amber-400 font-medium">
              ({assigned_quantity} {isIt ? "assegnate" : "assigned"})
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={isAssigning ? () => setIsAssigning(false) : handleOpenAssign}
          disabled={available_quantity <= 0}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
            available_quantity > 0
              ? isAssigning
                ? "bg-slate-800 hover:bg-slate-700 text-slate-300"
                : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm"
              : "bg-slate-800 text-slate-500 cursor-not-allowed"
          }`}
          title={
            available_quantity <= 0
              ? isIt
                ? "Tutte le copie sono attualmente assegnate o in prestito"
                : "All copies currently assigned or loaned"
              : ""
          }
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{isAssigning ? (isIt ? "Annulla" : "Cancel") : isIt ? "Assegna / Presta" : "Assign / Loan"}</span>
        </button>
      </div>

      {/* Error message */}
      {error && (
        <div className="mt-2.5 p-2 rounded-lg bg-rose-950/60 border border-rose-800/70 text-rose-300 text-[11px] flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Form: New Assignment */}
      {isAssigning && (
        <form onSubmit={handleConfirmAssign} className="mt-3 p-3 rounded-lg bg-slate-900 border border-indigo-500/30 space-y-2.5">
          <div className="font-semibold text-slate-200 text-xs flex items-center justify-between">
            <span>{isIt ? "Nuova Assegnazione / Prestito" : "New Card Assignment"}</span>
            <span className="text-[11px] text-indigo-400 font-normal">
              {isIt ? `Max ${available_quantity} copie` : `Max ${available_quantity} copies`}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {isIt ? "Quantità" : "Quantity"} *
              </label>
              <input
                type="number"
                min={1}
                max={available_quantity}
                value={assignForm.quantity}
                onChange={(e) => setAssignForm({ ...assignForm, quantity: Math.max(1, parseInt(e.target.value) || 1) })}
                className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1 text-slate-100 text-xs focus:border-indigo-500 focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {isIt ? "Tipo" : "Type"}
              </label>
              <select
                value={assignForm.assignmentType}
                onChange={(e) => setAssignForm({ ...assignForm, assignmentType: e.target.value as "loan" | "personal" })}
                className="w-full rounded bg-slate-950 border border-slate-700 px-2 py-1 text-slate-100 text-xs focus:border-indigo-500 focus:outline-none"
              >
                <option value="loan">{isIt ? "Prestito ad amico" : "Loan to friend"}</option>
                <option value="personal">{isIt ? "Mazzo personale" : "Personal deck"}</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              {isIt ? "Destinatario (Persona / Amico)" : "Recipient"} *
            </label>
            <input
              type="text"
              placeholder={isIt ? "Es. Marco, Matteo, Io..." : "E.g. John, Me..."}
              value={assignForm.recipient}
              onChange={(e) => setAssignForm({ ...assignForm, recipient: e.target.value })}
              className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1 text-slate-100 text-xs focus:border-indigo-500 focus:outline-none"
              required
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              {isIt ? "Mazzo / Destinazione / Evento" : "Deck / Destination / Event"}
            </label>
            <input
              type="text"
              placeholder={isIt ? "Es. Mazzo Commander Zombie, Torneo Modern..." : "E.g. Modern Burn, FNM..."}
              value={assignForm.destination}
              onChange={(e) => setAssignForm({ ...assignForm, destination: e.target.value })}
              className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1 text-slate-100 text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              {isIt ? "Note aggiuntive" : "Notes"}
            </label>
            <input
              type="text"
              placeholder={isIt ? "Es. Prestata per torneo di venerdì..." : "E.g. Borrowed for Friday tournament..."}
              value={assignForm.notes}
              onChange={(e) => setAssignForm({ ...assignForm, notes: e.target.value })}
              className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1 text-slate-100 text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setIsAssigning(false)}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs"
            >
              {isIt ? "Annulla" : "Cancel"}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-3 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow disabled:opacity-50"
            >
              {submitting ? (isIt ? "Salvataggio..." : "Saving...") : isIt ? "Conferma Assegnazione" : "Confirm Assignment"}
            </button>
          </div>
        </form>
      )}

      {/* Form: Return Copies */}
      {returningAssignment && (
        <form onSubmit={handleConfirmReturn} className="mt-3 p-3 rounded-lg bg-amber-950/30 border border-amber-600/40 space-y-2.5">
          <div className="font-semibold text-amber-200 text-xs flex items-center justify-between">
            <span>
              {isIt ? `Restituisci copie da ${returningAssignment.recipient}` : `Return copies from ${returningAssignment.recipient}`}
            </span>
            <span className="text-[11px] text-amber-300/80 font-normal">
              {returningAssignment.active_quantity} {isIt ? "ancora assegnate" : "still active"}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {isIt ? "Copie da Restituire" : "Copies to return"} *
              </label>
              <input
                type="number"
                min={1}
                max={returningAssignment.active_quantity}
                value={returnQuantity}
                onChange={(e) => setReturnQuantity(Math.max(1, Math.min(returningAssignment.active_quantity, parseInt(e.target.value) || 1)))}
                className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1 text-slate-100 text-xs focus:border-amber-500 focus:outline-none"
                required
              />
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={() => setReturnQuantity(returningAssignment.active_quantity)}
                className="w-full py-1 px-2 rounded bg-amber-900/50 hover:bg-amber-800/60 border border-amber-700/50 text-amber-200 text-xs text-center"
              >
                {isIt ? `Restituisci Tutto (${returningAssignment.active_quantity})` : `Return All (${returningAssignment.active_quantity})`}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              {isIt ? "Note restituzione" : "Return notes"}
            </label>
            <input
              type="text"
              placeholder={isIt ? "Es. Restituita dopo il torneo..." : "E.g. Returned in good condition..."}
              value={returnNotes}
              onChange={(e) => setReturnNotes(e.target.value)}
              className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1 text-slate-100 text-xs focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setReturningAssignment(null)}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs"
            >
              {isIt ? "Annulla" : "Cancel"}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-3 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold shadow disabled:opacity-50"
            >
              {submitting ? (isIt ? "Restituzione..." : "Returning...") : isIt ? "Conferma Restituzione" : "Confirm Return"}
            </button>
          </div>
        </form>
      )}

      {/* Active Assignments List */}
      <div className="mt-2.5 space-y-1.5">
        {active_assignments.length > 0 ? (
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider px-0.5">
              {isIt ? "Assegnazioni attive" : "Active assignments"} ({active_assignments.length})
            </div>
            {active_assignments.map((assignment) => (
              <div
                key={assignment.id}
                className="flex items-center justify-between p-2 rounded-lg bg-slate-900/90 border border-slate-800 hover:border-slate-700 transition-colors"
              >
                <div className="min-w-0 pr-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-slate-200 flex items-center gap-1">
                      <User className="w-3 h-3 text-indigo-400 shrink-0" />
                      {assignment.recipient}
                    </span>

                    <span
                      className={`px-1.5 py-0.2 rounded text-[10px] font-medium border ${
                        assignment.assignment_type === "loan"
                          ? "bg-amber-500/15 border-amber-500/30 text-amber-300"
                          : "bg-blue-500/15 border-blue-500/30 text-blue-300"
                      }`}
                    >
                      {assignment.assignment_type === "loan"
                        ? isIt ? "Prestito" : "Loan"
                        : isIt ? "Personale" : "Personal"}
                    </span>

                    <span className="font-bold text-amber-300 text-xs">
                      {assignment.active_quantity} {assignment.active_quantity === 1 ? (isIt ? "copia" : "copy") : (isIt ? "copie" : "copies")}
                      {assignment.quantity > assignment.active_quantity && (
                        <span className="font-normal text-slate-400 text-[10px] ml-1">
                          (su {assignment.quantity} iniziali)
                        </span>
                      )}
                    </span>
                  </div>

                  {assignment.destination && (
                    <div className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                      <Folder className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                      <span className="truncate">{assignment.destination}</span>
                    </div>
                  )}

                  {assignment.notes && (
                    <div className="text-[10px] text-slate-400 italic mt-0.5 truncate">
                      "{assignment.notes}"
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleOpenReturn(assignment)}
                  className="shrink-0 px-2 py-1 rounded bg-slate-800 hover:bg-amber-900/60 hover:text-amber-200 border border-slate-700 hover:border-amber-700 text-slate-300 text-[11px] font-medium transition-colors flex items-center gap-1"
                  title={isIt ? "Restituisci copie al proprietario" : "Return copies"}
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{isIt ? "Restituisci" : "Return"}</span>
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-1 px-0.5 text-[11px] text-slate-400">
            {isIt ? "Nessuna copia attualmente in prestito o assegnata ad altri mazzi." : "No copies currently on loan or assigned."}
          </div>
        )}
      </div>

      {/* History Audit Log Accordion */}
      {history.length > 0 && (
        <div className="mt-2.5 pt-2 border-t border-slate-800/80">
          <button
            type="button"
            onClick={() => setIsHistoryOpen(!isHistoryOpen)}
            className="w-full flex items-center justify-between text-[11px] font-medium text-slate-400 hover:text-slate-200 transition-colors py-0.5"
          >
            <span className="flex items-center gap-1">
              <History className="w-3 h-3 text-indigo-400" />
              {isIt ? "Storico Operazioni & Movimenti" : "Audit History"} ({history.length})
            </span>
            {isHistoryOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {isHistoryOpen && (
            <div className="mt-2 max-h-36 overflow-y-auto space-y-1.5 pr-1 text-[11px]">
              {history.map((event) => {
                const isAssigned = event.event_type === "assigned";
                const isPartial = event.event_type === "partial_return";
                const formattedDate = new Date(event.created_at).toLocaleDateString(undefined, {
                  day: "2-digit",
                  month: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                });

                return (
                  <div
                    key={event.id}
                    className="p-1.5 rounded bg-slate-900/70 border border-slate-800/80 flex items-start justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`font-semibold ${
                            isAssigned
                              ? "text-indigo-300"
                              : isPartial
                              ? "text-amber-300"
                              : "text-emerald-300"
                          }`}
                        >
                          {isAssigned
                            ? isIt ? `+ Assegnate ${event.quantity} copie` : `+ Assigned ${event.quantity} copies`
                            : isPartial
                            ? isIt ? `↩ Restituite ${event.quantity} copie (parziale)` : `↩ Returned ${event.quantity} copies (partial)`
                            : isIt ? `✓ Restituite ${event.quantity} copie (completato)` : `✓ Returned ${event.quantity} copies (completed)`}
                        </span>
                        <span className="text-slate-400 text-[10px]">a/da {event.recipient}</span>
                      </div>

                      {event.destination && (
                        <div className="text-[10px] text-slate-400">
                          {isIt ? "Destinazione:" : "Destination:"} {event.destination}
                        </div>
                      )}

                      {event.notes && (
                        <div className="text-[10px] text-slate-400 italic">"{event.notes}"</div>
                      )}
                    </div>

                    <span className="text-[10px] text-slate-400 shrink-0 font-mono">
                      {formattedDate}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
