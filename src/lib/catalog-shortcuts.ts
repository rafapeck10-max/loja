import {
  matchesCatalogDimensionLimits,
  matchesCatalogFeatures,
  matchesCatalogSearch,
} from "./catalog-search.ts";
import { categoryMatches } from "./constants.ts";
import type { CatalogFilterState } from "./catalog-url-state.ts";
import { productDisplayPrice } from "./product-display-price.ts";

export interface ShortcutProduct {
  nome: string;
  categoria: string;
  descricao?: string | null;
  medidas?: string | null;
  cores?: string[] | null;
  materiais?: string[] | null;
  caracteristicas?: string[] | null;
  width_cm?: number | null;
  height_cm?: number | null;
  depth_closed_cm?: number | null;
  depth_open_cm?: number | null;
  preco_novo: number;
  variacoes_preco?: Array<{ name?: string | null; sale_price?: number | null }> | null;
}

export interface CatalogShortcut {
  id: string;
  label: string;
  patch: Partial<CatalogFilterState>;
  searchKeyword?: string;
}

const DEFAULT_RESET_VALUES: Record<string, string> = {
  minPrice: "",
  maxPrice: "",
  material: "all",
  color: "all",
  feature: "all",
  dimension: "",
  widthMaxCm: "",
  heightMaxCm: "",
  depthClosedMaxCm: "",
  depthOpenMaxCm: "",
};

const SOFA_SHORTCUTS: readonly CatalogShortcut[] = [
  { id: "compacto-200", label: "Sala compacta (até 2,00 m)", patch: { widthMaxCm: "200" } },
  { id: "retratil", label: "Retrátil", patch: { feature: "Retrátil" } },
  { id: "reclinavel", label: "Reclinável", patch: { feature: "Reclinável" } },
  {
    id: "sofa-cama",
    label: "Sofá-cama",
    patch: { feature: "Com baú" },
    searchKeyword: "sofa-cama",
  },
  { id: "com-chaise", label: "Com chaise", patch: { feature: "Com chaise" } },
  { id: "ate-1500", label: "Até R$ 1.500", patch: { maxPrice: "1500" } },
];

const BEDROOM_SHORTCUTS: readonly CatalogShortcut[] = [
  { id: "portas-correr", label: "Portas de correr", patch: { feature: "Portas de correr" } },
  { id: "com-espelho", label: "Com espelho", patch: { feature: "Com espelho" } },
  { id: "com-gavetas", label: "Com gavetas", patch: { feature: "Com gavetas" } },
  { id: "com-bau", label: "Com baú", patch: { feature: "Com baú" } },
  { id: "bicama", label: "Bicama", patch: { feature: "Bicama" } },
  { id: "ate-1000", label: "Até R$ 1.000", patch: { maxPrice: "1000" } },
];

const KITCHEN_SHORTCUTS: readonly CatalogShortcut[] = [
  { id: "compacta-180", label: "Compactas (até 1,80 m)", patch: { widthMaxCm: "180" } },
  { id: "modulado", label: "Modulado", patch: { feature: "Modulado" } },
  { id: "com-gavetas", label: "Com gavetas", patch: { feature: "Com gavetas" } },
  { id: "ate-1000", label: "Até R$ 1.000", patch: { maxPrice: "1000" } },
];

const MATTRESS_SHORTCUTS: readonly CatalogShortcut[] = [
  { id: "cama-box", label: "Cama box", patch: { feature: "Cama box" } },
  { id: "com-bau", label: "Com baú", patch: { feature: "Com baú" } },
  { id: "ate-1000", label: "Até R$ 1.000", patch: { maxPrice: "1000" } },
  { id: "ate-1800", label: "Até R$ 1.800", patch: { maxPrice: "1800" } },
];

const GENERAL_SHORTCUTS: readonly CatalogShortcut[] = [
  { id: "ate-500", label: "Até R$ 500", patch: { maxPrice: "500" } },
  { id: "ate-1000", label: "Até R$ 1.000", patch: { maxPrice: "1000" } },
  { id: "ate-1800", label: "Até R$ 1.800", patch: { maxPrice: "1800" } },
  { id: "retratil", label: "Retrátil", patch: { feature: "Retrátil" } },
  { id: "portas-correr", label: "Portas de correr", patch: { feature: "Portas de correr" } },
  { id: "com-espelho", label: "Com espelho", patch: { feature: "Com espelho" } },
];

function shortcutCandidates(categorySlug: string): readonly CatalogShortcut[] {
  if (
    categorySlug === "sofas" ||
    categorySlug === "sofas-individuais" ||
    categorySlug === "sofas-cama" ||
    categorySlug === "conjuntos-estofados" ||
    categorySlug === "sofas-de-canto" ||
    categorySlug === "sala-de-estar"
  ) {
    return SOFA_SHORTCUTS.filter((item) => !item.searchKeyword);
  }
  if (
    categorySlug === "dormitorios" ||
    categorySlug === "roupeiros" ||
    categorySlug === "camas-casal" ||
    categorySlug === "camas-solteiro" ||
    categorySlug === "camas-com-bau" ||
    categorySlug === "comodas"
  ) {
    return BEDROOM_SHORTCUTS;
  }
  if (
    categorySlug === "cozinha" ||
    categorySlug === "cozinhas-completas" ||
    categorySlug === "cozinhas-compactas" ||
    categorySlug === "kits-cozinha" ||
    categorySlug === "armarios-cozinha" ||
    categorySlug === "balcoes-aereos"
  ) {
    return KITCHEN_SHORTCUTS;
  }
  if (
    categorySlug === "colchoes-e-bases" ||
    categorySlug === "colchoes" ||
    categorySlug === "cama-box"
  ) {
    return MATTRESS_SHORTCUTS;
  }
  return GENERAL_SHORTCUTS;
}

function productMatchesShortcut(product: ShortcutProduct, shortcut: CatalogShortcut): boolean {
  const { patch } = shortcut;
  const price = productDisplayPrice(product);
  if (patch.maxPrice) {
    const max = Number(patch.maxPrice.replace(",", "."));
    if (!Number.isFinite(max) || price > max) return false;
  }
  if (patch.minPrice) {
    const min = Number(patch.minPrice.replace(",", "."));
    if (!Number.isFinite(min) || price < min) return false;
  }
  if (patch.feature && !matchesCatalogFeatures(product, patch.feature)) return false;
  if (patch.widthMaxCm) {
    const widthCm = Number(patch.widthMaxCm.replace(",", "."));
    if (!Number.isFinite(widthCm) || !matchesCatalogDimensionLimits(product, { widthCm })) {
      return false;
    }
  }
  if (shortcut.searchKeyword && !matchesCatalogSearch(product, shortcut.searchKeyword)) {
    return false;
  }
  if (categoryMatches(product.categoria, "sofas") || product.categoria) return true;
  return true;
}

/** Return only guided-selling shortcuts that match at least one product in the current slice. */
export function guidedShortcutsForCategory(
  categorySlug: string,
  products: readonly ShortcutProduct[],
): CatalogShortcut[] {
  if (!products.length) return [];
  return shortcutCandidates(categorySlug).filter((shortcut) =>
    products.some((product) => productMatchesShortcut(product, shortcut)),
  );
}

export function isCatalogShortcutActive(
  shortcut: CatalogShortcut,
  filterState: CatalogFilterState,
): boolean {
  const entries = Object.entries(shortcut.patch) as Array<[keyof CatalogFilterState, string]>;
  return entries.length > 0 && entries.every(([key, value]) => filterState[key] === value);
}

export function toggleCatalogShortcutPatch(
  shortcut: CatalogShortcut,
  filterState: CatalogFilterState,
): Partial<CatalogFilterState> {
  if (isCatalogShortcutActive(shortcut, filterState)) {
    const cleared: Partial<CatalogFilterState> = {};
    for (const key of Object.keys(shortcut.patch) as Array<keyof CatalogFilterState>) {
      if (key in DEFAULT_RESET_VALUES) {
        (cleared as Record<string, string>)[key] = DEFAULT_RESET_VALUES[key];
      }
    }
    return cleared;
  }
  return shortcut.patch;
}
