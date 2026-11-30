import type { InventoryFilterInput, SearchFilterState } from "../../types";

export const DEFAULT_SEARCH_FILTER_STATE: SearchFilterState = {
  query: "",
  scope: "collection",
  types: [],
  colors: [],
  colorMode: "contains",
  colorIdentity: [],
  identityMode: "commander",
  rarities: [],
  setCode: "",
  cmcOp: "<=",
  cmcVal: "",
  powOp: ">=",
  powVal: "",
  touOp: ">=",
  touVal: "",
  loyOp: "=",
  loyVal: "",
  priceCurrency: "EUR",
  priceMin: "",
  priceMax: "",
  language: "any",
  finish: "all",
  condition: "all",
  locationId: "all",
  quantityOp: ">=",
  quantityVal: "",
  oracleText: "",
  artist: "",
  sortField: "name",
  sortDirection: "asc",
  viewMode: "grid",
};

/**
 * Build a Scryfall-compatible query string from structured filter controls.
 */
export function buildScryfallQuery(state: SearchFilterState): string {
  const parts: string[] = [];

  // Free text query (strip out any existing filter prefixes to avoid duplication if present)
  if (state.query.trim()) {
    parts.push(state.query.trim());
  }

  // Types
  for (const t of state.types) {
    if (t.includes(" ")) {
      parts.push(`t:"${t}"`);
    } else {
      parts.push(`t:${t.toLowerCase()}`);
    }
  }

  // Colors
  if (state.colorMode === "colorless") {
    parts.push("c:c");
  } else if (state.colors.length > 0) {
    const colStr = state.colors.join("").toLowerCase();
    switch (state.colorMode) {
      case "exact":
        parts.push(`c=${colStr}`);
        break;
      case "at_least_one":
        if (state.colors.length === 1) {
          parts.push(`c:${colStr}`);
        } else {
          parts.push(`(${state.colors.map((c) => `c:${c.toLowerCase()}`).join(" or ")})`);
        }
        break;
      case "exclude":
        for (const c of state.colors) {
          parts.push(`-c:${c.toLowerCase()}`);
        }
        break;
      case "contains":
      default:
        parts.push(`c:${colStr}`);
        break;
    }
  }

  // Color Identity
  if (state.identityMode === "colorless") {
    parts.push("id:c");
  } else if (state.colorIdentity.length > 0) {
    const idStr = state.colorIdentity.join("").toLowerCase();
    switch (state.identityMode) {
      case "exact":
        parts.push(`id=${idStr}`);
        break;
      case "at_least_one":
        if (state.colorIdentity.length === 1) {
          parts.push(`id:${idStr}`);
        } else {
          parts.push(`(${state.colorIdentity.map((c) => `id:${c.toLowerCase()}`).join(" or ")})`);
        }
        break;
      case "commander":
      default:
        parts.push(`id<=${idStr}`);
        break;
    }
  }

  // Rarities
  if (state.rarities.length > 0) {
    if (state.rarities.length === 1) {
      parts.push(`r:${state.rarities[0].toLowerCase()}`);
    } else {
      parts.push(`(${state.rarities.map((r) => `r:${r.toLowerCase()}`).join(" or ")})`);
    }
  }

  // Set Code
  if (state.setCode.trim()) {
    parts.push(`s:${state.setCode.trim().toLowerCase()}`);
  }

  // Numeric stats
  if (state.cmcVal.trim() && !isNaN(Number(state.cmcVal))) {
    parts.push(`mv${state.cmcOp || "="}${state.cmcVal.trim()}`);
  }
  if (state.powVal.trim()) {
    parts.push(`pow${state.powOp || "="}${state.powVal.trim()}`);
  }
  if (state.touVal.trim()) {
    parts.push(`tou${state.touOp || "="}${state.touVal.trim()}`);
  }
  if (state.loyVal.trim()) {
    parts.push(`loy${state.loyOp || "="}${state.loyVal.trim()}`);
  }

  // Prices
  const curr = state.priceCurrency.toLowerCase();
  if (state.priceMin.trim() && !isNaN(Number(state.priceMin))) {
    parts.push(`${curr}>=${state.priceMin.trim()}`);
  }
  if (state.priceMax.trim() && !isNaN(Number(state.priceMax))) {
    parts.push(`${curr}<=${state.priceMax.trim()}`);
  }

  // Finishes
  if (state.finish === "foil") {
    parts.push("is:foil");
  } else if (state.finish === "nonfoil") {
    parts.push("is:nonfoil");
  } else if (state.finish === "etched") {
    parts.push("is:etched");
  }

  // Language
  if (state.language && state.language !== "any") {
    parts.push(`lang:${state.language.toLowerCase()}`);
  }

  // Oracle text
  if (state.oracleText.trim()) {
    parts.push(`o:"${state.oracleText.trim()}"`);
  }

  // Artist
  if (state.artist.trim()) {
    parts.push(`a:"${state.artist.trim()}"`);
  }

  // Collection specific query tokens
  if (state.scope === "collection") {
    if (state.quantityVal.trim() && !isNaN(Number(state.quantityVal))) {
      parts.push(`qty${state.quantityOp || "="}${state.quantityVal.trim()}`);
    }
    if (state.condition && state.condition !== "all") {
      parts.push(`condition:${state.condition}`);
    }
    if (state.locationId === "unassigned") {
      parts.push("is:unassigned");
    }
  }

  return parts.join(" ");
}

/**
 * Converts SearchFilterState into backend InventoryFilterInput.
 */
export function stateToInventoryFilter(state: SearchFilterState): InventoryFilterInput {
  const pMin = state.priceMin.trim() && !isNaN(Number(state.priceMin))
    ? Math.round(Number(state.priceMin) * 100)
    : null;
  const pMax = state.priceMax.trim() && !isNaN(Number(state.priceMax))
    ? Math.round(Number(state.priceMax) * 100)
    : null;
  const qVal = state.quantityVal.trim() && !isNaN(Number(state.quantityVal))
    ? parseInt(state.quantityVal, 10)
    : null;
  const cmcNum = state.cmcVal.trim() && !isNaN(Number(state.cmcVal))
    ? parseFloat(state.cmcVal)
    : null;

  return {
    search: state.query.trim() || null,
    collection_id: null,
    types: state.types.length > 0 ? state.types : null,
    colors: state.colorMode === "colorless" ? [] : (state.colors.length > 0 ? state.colors : null),
    color_mode: state.colorMode,
    identity: state.identityMode === "colorless" ? [] : (state.colorIdentity.length > 0 ? state.colorIdentity : null),
    identity_mode: state.identityMode,
    rarities: state.rarities.length > 0 ? state.rarities : null,
    set_code: state.setCode.trim() || null,
    cmc_op: cmcNum !== null ? state.cmcOp : null,
    cmc_val: cmcNum,
    pow_op: state.powVal.trim() ? state.powOp : null,
    pow_val: state.powVal.trim() || null,
    tou_op: state.touVal.trim() ? state.touOp : null,
    tou_val: state.touVal.trim() || null,
    loy_op: state.loyVal.trim() ? state.loyOp : null,
    loy_val: state.loyVal.trim() || null,
    price_min: pMin,
    price_max: pMax,
    price_currency: state.priceCurrency,
    language: state.language && state.language !== "any" ? state.language : null,
    finish: state.finish && state.finish !== "all" ? state.finish : null,
    condition: state.condition && state.condition !== "all" ? state.condition : null,
    location_id: state.locationId && state.locationId !== "all" ? state.locationId : null,
    quantity_op: qVal !== null ? state.quantityOp : null,
    quantity_value: qVal,
    oracle_text: state.oracleText.trim() || null,
    artist: state.artist.trim() || null,
    sort_field: state.sortField,
    sort_direction: state.sortDirection,
  };
}

/**
 * Counts total active filters (excluding default text query).
 */
export function countActiveFilters(state: SearchFilterState): number {
  let count = 0;
  if (state.types.length > 0) count += state.types.length;
  if (state.colorMode === "colorless" || state.colors.length > 0) count++;
  if (state.identityMode === "colorless" || state.colorIdentity.length > 0) count++;
  if (state.rarities.length > 0) count += state.rarities.length;
  if (state.setCode.trim()) count++;
  if (state.cmcVal.trim()) count++;
  if (state.powVal.trim()) count++;
  if (state.touVal.trim()) count++;
  if (state.loyVal.trim()) count++;
  if (state.priceMin.trim() || state.priceMax.trim()) count++;
  if (state.finish && state.finish !== "all") count++;
  if (state.condition && state.condition !== "all") count++;
  if (state.language && state.language !== "any") count++;
  if (state.locationId && state.locationId !== "all") count++;
  if (state.quantityVal.trim()) count++;
  if (state.oracleText.trim()) count++;
  if (state.artist.trim()) count++;
  return count;
}
