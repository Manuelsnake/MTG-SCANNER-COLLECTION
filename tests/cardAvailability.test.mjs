import assert from "node:assert/strict";
import test from "node:test";

function computeAvailability(totalOwned, assignments) {
  const activeAssigned = assignments
    .filter((a) => a.status !== "returned")
    .reduce((sum, a) => sum + a.activeQuantity, 0);

  const available = Math.max(0, totalOwned - activeAssigned);
  return {
    totalOwned,
    activeAssigned,
    available,
  };
}

function createAssignment(state, { quantity, recipient, type, destination, notes }) {
  if (quantity <= 0) throw new Error("Quantity must be > 0");
  if (quantity > state.available) throw new Error(`Cannot assign ${quantity}: only ${state.available} available`);

  const newAssignment = {
    id: `assign_${Date.now()}_${Math.random()}`,
    quantity,
    activeQuantity: quantity,
    recipient,
    assignmentType: type,
    destination: destination || null,
    notes: notes || null,
    status: "active",
  };

  const assignments = [...state.assignments, newAssignment];
  const avail = computeAvailability(state.totalOwned, assignments);

  return {
    ...avail,
    assignments,
    events: [
      ...state.events,
      {
        type: "assigned",
        quantity,
        recipient,
        destination,
      },
    ],
  };
}

function returnAssignment(state, assignmentId, quantityToReturn) {
  const target = state.assignments.find((a) => a.id === assignmentId);
  if (!target) throw new Error("Assignment not found");
  if (quantityToReturn <= 0) throw new Error("Return quantity must be > 0");
  if (quantityToReturn > target.activeQuantity) {
    throw new Error(`Cannot return ${quantityToReturn}: only ${target.activeQuantity} assigned`);
  }

  const newActive = target.activeQuantity - quantityToReturn;
  const newStatus = newActive === 0 ? "returned" : "partially_returned";

  const updatedAssignments = state.assignments.map((a) => {
    if (a.id === assignmentId) {
      return {
        ...a,
        activeQuantity: newActive,
        status: newStatus,
      };
    }
    return a;
  });

  const avail = computeAvailability(state.totalOwned, updatedAssignments);

  return {
    ...avail,
    assignments: updatedAssignments,
    events: [
      ...state.events,
      {
        type: newStatus === "returned" ? "returned" : "partial_return",
        quantity: quantityToReturn,
        recipient: target.recipient,
      },
    ],
  };
}

test("Disponibilità e prestiti: calcolo disponibilità, vincoli e restituzioni parziali/totali", () => {
  // 1. Possedute 6 copie: 6/6 disponibili
  let state = {
    totalOwned: 6,
    activeAssigned: 0,
    available: 6,
    assignments: [],
    events: [],
  };

  assert.equal(state.totalOwned, 6);
  assert.equal(state.available, 6);
  assert.equal(state.activeAssigned, 0);

  // 2. Assegna 2 copie a Marco (prestito): 4/6 disponibili
  state = createAssignment(state, {
    quantity: 2,
    recipient: "Marco",
    type: "loan",
    destination: "Modern Burn",
    notes: "FNM",
  });

  assert.equal(state.totalOwned, 6, "Le copie fisicamente possedute non devono MAI variare");
  assert.equal(state.activeAssigned, 2);
  assert.equal(state.available, 4);

  // 3. Assegna 1 copia a mazzo personale: 3/6 disponibili
  state = createAssignment(state, {
    quantity: 1,
    recipient: "Io",
    type: "personal",
    destination: "Mazzo Commander Zombie",
  });

  assert.equal(state.totalOwned, 6);
  assert.equal(state.activeAssigned, 3);
  assert.equal(state.available, 3);

  // 4. Tentativo di assegnare 4 copie (eccede le 3 disponibili) -> errore atteso
  assert.throws(
    () =>
      createAssignment(state, {
        quantity: 4,
        recipient: "Luigi",
        type: "loan",
      }),
    /only 3 available/
  );

  // 5. Restituzione parziale: Marco restituisce 1 copia delle 2 -> 4/6 disponibili
  const marcoLoan = state.assignments.find((a) => a.recipient === "Marco");
  state = returnAssignment(state, marcoLoan.id, 1);

  assert.equal(state.totalOwned, 6);
  assert.equal(state.activeAssigned, 2);
  assert.equal(state.available, 4);
  const updatedMarco = state.assignments.find((a) => a.id === marcoLoan.id);
  assert.equal(updatedMarco.status, "partially_returned");
  assert.equal(updatedMarco.activeQuantity, 1);
  assert.equal(updatedMarco.quantity, 2, "La quantità iniziale registrata rimane intatta nello storico");

  // 6. Restituzione totale: Marco restituisce la restante 1 copia -> 5/6 disponibili
  state = returnAssignment(state, marcoLoan.id, 1);

  assert.equal(state.totalOwned, 6);
  assert.equal(state.activeAssigned, 1); // Solo la copia del mazzo personale
  assert.equal(state.available, 5);
  const finalizedMarco = state.assignments.find((a) => a.id === marcoLoan.id);
  assert.equal(finalizedMarco.status, "returned");
  assert.equal(finalizedMarco.activeQuantity, 0);

  // 7. Audit log eventi registrato
  assert.equal(state.events.length, 4);
  assert.equal(state.events[0].type, "assigned");
  assert.equal(state.events[1].type, "assigned");
  assert.equal(state.events[2].type, "partial_return");
  assert.equal(state.events[3].type, "returned");
});
