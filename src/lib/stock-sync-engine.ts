import {
  normalizeStockStatus,
  type ProductStockStatus,
  type StockMonitorProduct,
} from "./stock-monitor.ts";

export type SupplierSlug = "alpoim" | "tropical" | "sr-moveis";

export type RemoteStockAvailability = "disponivel" | "esgotado" | "unknown";

export interface RemoteSupplierItem {
  externalId?: string;
  sku?: string;
  references?: string[];
  name: string;
  url?: string;
  imageUrl?: string;
  availability: RemoteStockAvailability;
  rawStatusText?: string;
}

export interface SafetyBrakeOptions {
  minRemoteItems?: number;
  minMatchRate?: number;
  maxDisappearedRatio?: number;
  treatUnknownAsAvailable?: boolean;
}

export interface SupplierSyncUpdate {
  id: string;
  nome: string;
  currentStatus: ProductStockStatus;
  nextStatus: ProductStockStatus;
  reason: string;
}

export interface SupplierSyncPlan {
  supplier: string;
  remoteCount: number;
  storeCount: number;
  matchedCount: number;
  matchRate: number;
  missingCount: number;
  disappearedRatio: number;
  aborted: boolean;
  abortReason: string | null;
  updates: SupplierSyncUpdate[];
  missingStoreIds: string[];
  counts: {
    toDisponivel: number;
    toEsgotado: number;
    toRevisar: number;
    unchanged: number;
  };
}

export const SUPPLIER_CANONICAL_NAMES: Readonly<Record<SupplierSlug, string>> = {
  alpoim: "Alpoim Distribuidora",
  tropical: "Tropical Móveis",
  "sr-moveis": "SR Móveis Atacadão",
};

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeToken(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function normalizeUrlKey(rawUrl: string | null | undefined): string {
  if (!rawUrl) return "";
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.hostname.toLowerCase()}${pathname.toLowerCase()}`;
  } catch {
    return "";
  }
}

export function matchesCanonicalSupplier(
  fornecedor: string | null | undefined,
  slug: SupplierSlug,
): boolean {
  const norm = normalizeText(String(fornecedor ?? ""));
  if (!norm) return false;
  if (slug === "alpoim") return norm.includes("alpoim");
  if (slug === "tropical") return norm.includes("tropical");
  if (slug === "sr-moveis") {
    return (
      norm.includes("sr moveis") ||
      norm.includes("sr atacadao") ||
      norm.includes("novo milenio") ||
      norm.includes("novomilenio")
    );
  }
  return false;
}

const GENERIC_IMAGE_BASENAMES = new Set([
  "imagejpg",
  "imagejpeg",
  "imagepng",
  "imagewebp",
  "imagemjpg",
  "imagempng",
  "photojpg",
  "fotojpg",
  "fotopng",
  "placeholderjpg",
  "placeholderpng",
  "defaultjpg",
  "defaultpng",
  "produtojpg",
  "semfotojpg",
]);

export function extractImageFileKey(rawUrl: string | null | undefined): string {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  let pathname = trimmed;
  try {
    const parsed = new URL(trimmed);
    pathname = parsed.pathname;
  } catch {
    pathname = trimmed.split(/[?#]/)[0] ?? "";
  }
  const lastSegment = pathname.split("/").filter(Boolean).pop() ?? "";
  if (!lastSegment) return "";
  let decoded = lastSegment;
  try {
    decoded = decodeURIComponent(lastSegment);
  } catch {
    decoded = lastSegment;
  }
  // Strip WordPress generated dimension suffix (e.g. -300x300.jpg)
  const stripped = decoded
    .toLowerCase()
    .replace(/-\d{2,4}x\d{2,4}(?=\.[a-z0-9]{2,5}$)/i, "")
    .trim();
  const key = normalizeToken(stripped);
  if (key.length < 6 || GENERIC_IMAGE_BASENAMES.has(key)) return "";
  return key;
}

export function extractGlideRowId(rawUrl: string | null | undefined): string {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const match = rawUrl.match(/\/r\/([^/?#]+)(?:[?#].*)?$/i);
  if (!match?.[1]) return "";
  try {
    return decodeURIComponent(match[1]).trim();
  } catch {
    return match[1].trim();
  }
}

export function extractReferenceTokens(text: string | null | undefined): string[] {
  if (!text || typeof text !== "string") return [];
  const trimmed = text.replace(/\\n/g, "\n").trim();
  if (!trimmed) return [];

  const tokens = new Set<string>();
  const addToken = (raw: string) => {
    const tok = normalizeToken(raw);
    if (tok.length >= 2) tokens.add(tok);
  };

  for (const part of trimmed.split(/[|/;,:\r\n]+/)) {
    addToken(part);
  }
  if (!trimmed.includes("\n")) {
    addToken(trimmed);
  }

  // Extract patterns like "TROP 003015" or "TROP-003015"
  for (const match of trimmed.matchAll(/\b(trop)\s*[-_:]?\s*(\d{3,})\b/gi)) {
    addToken(`${match[1]}${match[2]}`);
    addToken(match[2]);
  }

  // Extract trailing slug IDs such as "alpoim-9169" or "sofa-bari-1024"
  const suffixMatch = trimmed.match(/-(\d{3,})$/);
  if (suffixMatch) addToken(suffixMatch[1]);

  return [...tokens];
}

const MATCH_STOP_WORDS = new Set([
  "de",
  "do",
  "da",
  "dos",
  "das",
  "em",
  "com",
  "para",
  "por",
  "e",
  "ou",
  "cm",
  "mm",
]);

function significantWords(value: string): string[] {
  return normalizeText(value)
    .split(" ")
    .filter((word) => word.length >= 2 && !MATCH_STOP_WORDS.has(word));
}

// ---------------------------------------------------------------------------
// Parser 1: Alpoim Distribuidora (WooCommerce Store API)
// ---------------------------------------------------------------------------

export function parseAlpoimStoreProducts(rawProducts: unknown[]): RemoteSupplierItem[] {
  if (!Array.isArray(rawProducts)) return [];
  const results: RemoteSupplierItem[] = [];

  for (const raw of rawProducts) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const name = String(item.name ?? "").trim();
    if (!name) continue;

    const idStr = item.id != null ? String(item.id).trim() : "";
    const sku = typeof item.sku === "string" ? item.sku.trim() : "";
    const slug = typeof item.slug === "string" ? item.slug.trim() : "";
    const url = typeof item.permalink === "string" ? item.permalink.trim() : "";

    const stockAvailability =
      item.stock_availability && typeof item.stock_availability === "object"
        ? (item.stock_availability as Record<string, unknown>)
        : null;
    const stockClass = String(stockAvailability?.class ?? "").toLowerCase();
    const stockText = String(stockAvailability?.text ?? "").trim();
    const isInStock = item.is_in_stock;
    const isOnBackorder = item.is_on_backorder === true;

    let availability: RemoteStockAvailability = "unknown";
    if (
      stockClass === "out-of-stock" ||
      stockClass === "outofstock" ||
      (isInStock === false && !isOnBackorder)
    ) {
      availability = "esgotado";
    } else if (isInStock === true || stockClass === "in-stock" || stockClass === "instock") {
      availability = "disponivel";
    } else if (/fora de estoque|esgotad|indispon[ií]vel/i.test(stockText)) {
      availability = "esgotado";
    } else if (/em estoque|dispon[ií]vel/i.test(stockText)) {
      availability = "disponivel";
    }

    const images = Array.isArray(item.images) ? item.images : [];
    const firstImage =
      images[0] && typeof images[0] === "object"
        ? String((images[0] as Record<string, unknown>).src ?? "").trim()
        : "";

    const references = [sku, idStr, slug].filter(Boolean);
    results.push({
      ...(idStr ? { externalId: idStr } : {}),
      ...(sku ? { sku } : {}),
      references,
      name,
      ...(url ? { url } : {}),
      ...(firstImage ? { imageUrl: firstImage } : {}),
      availability,
      ...(stockText ? { rawStatusText: stockText } : {}),
    });
  }

  return results;
}

export async function fetchAlpoimPublicCatalog(options?: {
  maxPages?: number;
  perPage?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  includeOutOfStockPass?: boolean;
}): Promise<{ items: RemoteSupplierItem[]; pagesFetched: number; totalHeader: number | null }> {
  const maxPages = options?.maxPages ?? 25;
  const perPage = options?.perPage ?? 100;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const includeOutOfStockPass = options?.includeOutOfStockPass !== false;

  const baseUrl = "https://alpoimdistribuidora.com.br/wp-json/wc/store/v1/products";
  const merged = new Map<string, RemoteSupplierItem>();
  let pagesFetched = 0;
  let totalHeader: number | null = null;

  const dedupeKey = (item: RemoteSupplierItem): string => {
    if (item.externalId) return `id:${item.externalId}`;
    if (item.sku) return `sku:${normalizeToken(item.sku)}`;
    const urlKey = normalizeUrlKey(item.url);
    if (urlKey) return `url:${urlKey}`;
    return `name:${normalizeText(item.name)}`;
  };

  const mergeItem = (item: RemoteSupplierItem) => {
    const key = dedupeKey(item);
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, item);
      return;
    }
    // Prefer explicit esgotado when merging main + outofstock passes
    if (item.availability === "esgotado") {
      merged.set(key, { ...existing, ...item, availability: "esgotado" });
    } else if (existing.availability === "unknown" && item.availability === "disponivel") {
      merged.set(key, { ...existing, ...item, availability: "disponivel" });
    }
  };

  const fetchJsonPage = async (url: string): Promise<{ data: unknown[]; res: Response } | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method: "GET",
        signal: controller.signal,
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; MobiStockSync/1.0)",
          accept: "application/json",
        },
      });
      if (!res.ok) return null;
      const parsed: unknown = await res.json();
      if (!Array.isArray(parsed)) return null;
      return { data: parsed, res };
    } finally {
      clearTimeout(timer);
    }
  };

  for (let page = 1; page <= maxPages; page++) {
    const pageUrl = `${baseUrl}?per_page=${perPage}&page=${page}`;
    const result = await fetchJsonPage(pageUrl);
    if (!result) break;
    pagesFetched++;

    if (page === 1) {
      const totalRaw = result.res.headers.get("x-wp-total");
      if (totalRaw && Number.isFinite(Number(totalRaw))) {
        totalHeader = Number(totalRaw);
      }
    }

    const totalPagesRaw = result.res.headers.get("x-wp-totalpages");
    const totalPages =
      totalPagesRaw && Number.isFinite(Number(totalPagesRaw)) ? Number(totalPagesRaw) : null;

    const items = parseAlpoimStoreProducts(result.data);
    for (const item of items) mergeItem(item);

    if (result.data.length < perPage) break;
    if (totalPages != null && page >= totalPages) break;
  }

  if (includeOutOfStockPass) {
    for (let page = 1; page <= 15; page++) {
      const outUrl = `${baseUrl}?stock_status=outofstock&per_page=${perPage}&page=${page}`;
      let result: { data: unknown[]; res: Response } | null = null;
      try {
        result = await fetchJsonPage(outUrl);
      } catch {
        break;
      }
      if (!result || result.data.length === 0) break;
      const items = parseAlpoimStoreProducts(result.data);
      for (const item of items) mergeItem(item);
      if (result.data.length < perPage) break;
      const totalPagesRaw = result.res.headers.get("x-wp-totalpages");
      const totalPages =
        totalPagesRaw && Number.isFinite(Number(totalPagesRaw)) ? Number(totalPagesRaw) : null;
      if (totalPages != null && page >= totalPages) break;
    }
  }

  return { items: [...merged.values()], pagesFetched, totalHeader };
}

// ---------------------------------------------------------------------------
// Parser 2: Tropical Móveis (Glide SPA payloads / detail records)
// ---------------------------------------------------------------------------

export function classifyTropicalAvailabilityTexts(
  texts: readonly string[],
): RemoteStockAvailability {
  let hasAvailable = false;
  let hasUnavailable = false;
  for (const raw of texts) {
    const text = String(raw ?? "").trim();
    if (!text) continue;
    if (/indispon[ií]vel|esgotad[oa]|sem estoque|fora de linha/i.test(text)) {
      hasUnavailable = true;
    } else if (/\bdispon[ií]vel\b/i.test(text)) {
      hasAvailable = true;
    }
  }
  if (hasAvailable) return "disponivel";
  if (hasUnavailable) return "esgotado";
  return "unknown";
}

function collectStrings(value: unknown, depth = 0): string[] {
  if (depth > 3 || value == null) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((entry) => collectStrings(entry, depth + 1));
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>).flatMap((entry) =>
      collectStrings(entry, depth + 1),
    );
  }
  return [];
}

function walkTropicalObject(
  node: unknown,
  out: RemoteSupplierItem[],
  visited: Set<object>,
  depth: number,
) {
  if (depth > 10 || node == null || typeof node !== "object") return;
  if (visited.has(node)) return;
  visited.add(node);

  if (Array.isArray(node)) {
    for (const entry of node) walkTropicalObject(entry, out, visited, depth + 1);
    return;
  }

  const obj = node as Record<string, unknown>;
  const nameRaw =
    obj.name ?? obj.nome ?? obj.title ?? obj.titulo ?? obj.produto ?? obj.product_name ?? "";
  const name = typeof nameRaw === "string" ? nameRaw.trim() : "";

  if (name.length >= 3 && name.length <= 160) {
    const refRaw = obj.references ?? obj.reference ?? obj.referencia ?? obj.sku ?? obj.codigo ?? "";
    const availRaw =
      obj.availability ?? obj.disponibilidade ?? obj.status ?? obj.estoque ?? obj.modules ?? "";
    const allTexts = [...collectStrings(refRaw), ...collectStrings(availRaw)];
    const refMatches = allTexts.join(" ").match(/\bTROP\s*[-_:]?\s*\d{3,}\b/gi) ?? [];
    const availability = classifyTropicalAvailabilityTexts(allTexts);

    if (refMatches.length > 0 || availability !== "unknown") {
      const urlRaw = obj.url ?? obj.source_url ?? obj.link ?? "";
      const imgRaw = obj.imageUrl ?? obj.image_url ?? obj.imagem ?? obj.foto ?? obj.image ?? "";
      const sku = typeof obj.sku === "string" && obj.sku.trim() ? obj.sku.trim() : refMatches[0];
      out.push({
        ...(sku ? { sku } : {}),
        references: [...new Set([...refMatches, ...collectStrings(refRaw)].filter(Boolean))],
        name,
        ...(typeof urlRaw === "string" && urlRaw.startsWith("http") ? { url: urlRaw.trim() } : {}),
        ...(typeof imgRaw === "string" && imgRaw.startsWith("http")
          ? { imageUrl: imgRaw.trim() }
          : {}),
        availability,
        ...(allTexts.length
          ? { rawStatusText: allTexts.slice(0, 6).join(" | ").slice(0, 240) }
          : {}),
      });
    }
  }

  for (const value of Object.values(obj)) {
    if (value && typeof value === "object") {
      walkTropicalObject(value, out, visited, depth + 1);
    }
  }
}

export function parseTropicalPayloadRecords(payload: unknown): RemoteSupplierItem[] {
  const rawItems: RemoteSupplierItem[] = [];
  walkTropicalObject(payload, rawItems, new Set<object>(), 0);

  const deduped = new Map<string, RemoteSupplierItem>();
  for (const item of rawItems) {
    const key = item.sku
      ? `sku:${normalizeToken(item.sku)}`
      : normalizeUrlKey(item.url)
        ? `url:${normalizeUrlKey(item.url)}`
        : `name:${normalizeText(item.name)}`;
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, item);
    } else if (existing.availability === "unknown" && item.availability !== "unknown") {
      deduped.set(key, { ...existing, ...item });
    }
  }
  return [...deduped.values()];
}

function collectDirectStrings(node: unknown, depth = 0): string[] {
  if (depth > 2 || node == null) return [];
  if (typeof node === "string") return [node.trim()].filter(Boolean);
  if (Array.isArray(node)) {
    return node.flatMap((entry) => collectDirectStrings(entry, depth + 1));
  }
  if (typeof node === "object") {
    return Object.values(node as Record<string, unknown>).flatMap((entry) =>
      collectDirectStrings(entry, depth + 1),
    );
  }
  return [];
}

function pickBestTropicalTitle(strings: readonly string[], refs: readonly string[]): string {
  const refSet = new Set(refs.map((r) => normalizeToken(r)));
  for (const raw of strings) {
    const clean = raw.replace(/\s+/g, " ").trim();
    if (clean.length < 4 || clean.length > 140) continue;
    if (/^https?:\/\//i.test(clean)) continue;
    if (/^[A-Za-z0-9._-]{16,32}$/.test(clean) && !clean.includes(" ")) continue;
    if (/^\d{4}-\d{2}-\d{2}/.test(clean)) continue;
    if (/DISPON[IÍ]VEL|INDISPON[IÍ]VEL|ESGOTAD|MEDIDAS|^\s*TROP\s*\d+/i.test(clean)) continue;
    if (refSet.has(normalizeToken(clean))) continue;
    if (/[a-zA-ZÀ-ÿ]{3,}/.test(clean)) return clean;
  }
  return refs[0] || "";
}

function walkOpaqueGlideRows(
  node: unknown,
  knownRowIds: ReadonlySet<string> | undefined,
  out: RemoteSupplierItem[],
  visited: Set<object>,
  depth: number,
) {
  if (depth > 12 || node == null || typeof node !== "object") return;
  if (visited.has(node)) return;
  visited.add(node);

  if (Array.isArray(node)) {
    const flatStrings = collectDirectStrings(node, 1);
    const matchedRowId =
      knownRowIds && knownRowIds.size > 0 ? flatStrings.find((s) => knownRowIds.has(s)) || "" : "";
    const refMatches = flatStrings.join(" ").match(/\bTROP\s*[-_:]?\s*\d{3,}\b/gi) ?? [];
    if ((matchedRowId || refMatches.length > 0) && flatStrings.length <= 80) {
      const availability = classifyTropicalAvailabilityTexts(flatStrings);
      const uniqueRefs = [...new Set([matchedRowId, ...refMatches].filter(Boolean))];
      const name = pickBestTropicalTitle(flatStrings, uniqueRefs);
      if (name && (matchedRowId || availability !== "unknown")) {
        out.push({
          ...(matchedRowId ? { externalId: matchedRowId } : {}),
          ...(refMatches[0] ? { sku: refMatches[0] } : {}),
          references: uniqueRefs,
          name,
          availability,
          ...(availability !== "unknown"
            ? {
                rawStatusText: flatStrings
                  .filter((l) => /DISPON[IÍ]VEL|INDISPON[IÍ]VEL|ESGOTAD/i.test(l))
                  .slice(0, 4)
                  .join(" | ")
                  .slice(0, 220),
              }
            : {}),
        });
      }
    }
    for (const entry of node) {
      if (entry && typeof entry === "object") {
        walkOpaqueGlideRows(entry, knownRowIds, out, visited, depth + 1);
      }
    }
    return;
  }

  const obj = node as Record<string, unknown>;
  const objStrings = collectDirectStrings(obj, 1);
  const explicitRowId =
    typeof obj.$rowID === "string"
      ? obj.$rowID.trim()
      : typeof obj.rowID === "string"
        ? obj.rowID.trim()
        : typeof obj.rowId === "string"
          ? obj.rowId.trim()
          : "";
  const knownMatchedId =
    knownRowIds && knownRowIds.size > 0
      ? explicitRowId && knownRowIds.has(explicitRowId)
        ? explicitRowId
        : objStrings.find((s) => knownRowIds.has(s)) || ""
      : "";
  const refMatches = objStrings.join(" ").match(/\bTROP\s*[-_:]?\s*\d{3,}\b/gi) ?? [];

  if ((knownMatchedId || refMatches.length > 0) && objStrings.length <= 80) {
    const availability = classifyTropicalAvailabilityTexts(objStrings);
    const uniqueRefs = [
      ...new Set([knownMatchedId || explicitRowId, ...refMatches].filter(Boolean)),
    ];
    const name = pickBestTropicalTitle(objStrings, uniqueRefs);
    if (name && (knownMatchedId || availability !== "unknown")) {
      out.push({
        ...(knownMatchedId || explicitRowId ? { externalId: knownMatchedId || explicitRowId } : {}),
        ...(refMatches[0] ? { sku: refMatches[0] } : {}),
        references: uniqueRefs,
        name,
        availability,
        ...(availability !== "unknown"
          ? {
              rawStatusText: objStrings
                .filter((l) => /DISPON[IÍ]VEL|INDISPON[IÍ]VEL|ESGOTAD/i.test(l))
                .slice(0, 4)
                .join(" | ")
                .slice(0, 220),
            }
          : {}),
      });
    }
  }

  for (const value of Object.values(obj)) {
    if (value && typeof value === "object") {
      walkOpaqueGlideRows(value, knownRowIds, out, visited, depth + 1);
    }
  }
}

export function extractOpaqueGlideTropicalRows(
  payload: unknown,
  knownRowIds?: ReadonlySet<string>,
): RemoteSupplierItem[] {
  const rawItems: RemoteSupplierItem[] = [];
  walkOpaqueGlideRows(payload, knownRowIds, rawItems, new Set<object>(), 0);

  const deduped = new Map<string, RemoteSupplierItem>();
  for (const item of rawItems) {
    const key = item.externalId
      ? `row:${item.externalId}`
      : item.sku
        ? `sku:${normalizeToken(item.sku)}`
        : `name:${normalizeText(item.name)}`;
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, item);
    } else if (existing.availability === "unknown" && item.availability !== "unknown") {
      deduped.set(key, { ...existing, ...item });
    }
  }
  return [...deduped.values()];
}

// ---------------------------------------------------------------------------
// Parser 3: SR Móveis Atacadão (Vue 3 SPA API / DOM cards)
// ---------------------------------------------------------------------------

function classifySrAvailability(record: Record<string, unknown>): {
  availability: RemoteStockAvailability;
  rawStatusText?: string;
} {
  for (const field of [
    "saldo",
    "SALDO",
    "QTDE",
    "qtde",
    "estoque",
    "ESTOQUE",
    "quantidade",
    "QUANTIDADE",
    "qtd",
    "QTD",
    "stock",
    "qty",
  ]) {
    if (!(field in record)) continue;
    const raw = record[field];
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return {
        availability: raw <= 0 ? "esgotado" : "disponivel",
        rawStatusText: `${field}: ${raw}`,
      };
    }
    if (typeof raw === "string" && /^-?\d+(?:[.,]\d+)?$/.test(raw.trim())) {
      const num = Number(raw.trim().replace(",", "."));
      if (Number.isFinite(num)) {
        return {
          availability: num <= 0 ? "esgotado" : "disponivel",
          rawStatusText: `${field}: ${raw.trim()}`,
        };
      }
    }
  }

  for (const field of [
    "disponivel",
    "DISPONIVEL",
    "ativo",
    "ATIVO",
    "em_estoque",
    "in_stock",
    "available",
  ]) {
    if (!(field in record)) continue;
    const raw = record[field];
    if (typeof raw === "boolean") {
      return {
        availability: raw ? "disponivel" : "esgotado",
        rawStatusText: `${field}: ${raw}`,
      };
    }
    if (raw === 0 || raw === "0" || raw === "N" || raw === "n") {
      return { availability: "esgotado", rawStatusText: `${field}: ${String(raw)}` };
    }
    if (raw === 1 || raw === "1" || raw === "S" || raw === "s") {
      return { availability: "disponivel", rawStatusText: `${field}: ${String(raw)}` };
    }
  }

  for (const field of [
    "status",
    "STATUS",
    "situacao",
    "SITUACAO",
    "disponibilidade",
    "availability",
    "stock_status",
  ]) {
    if (!(field in record)) continue;
    const text = String(record[field] ?? "").trim();
    if (!text) continue;
    if (/indispon|esgotad|sem estoque|inativo|zero|outofstock|out of stock/i.test(text)) {
      return { availability: "esgotado", rawStatusText: text };
    }
    if (/\bdispon|ativo|em estoque|instock|in stock/i.test(text)) {
      return { availability: "disponivel", rawStatusText: text };
    }
  }

  return { availability: "unknown" };
}

function getSrName(obj: Record<string, unknown>): string {
  const raw =
    obj.NOME ??
    obj.nomeProduto ??
    obj.nome ??
    obj.DESCRICAO ??
    obj.descricao ??
    obj.produto ??
    obj.titulo ??
    obj.name ??
    obj.title;
  return typeof raw === "string" ? raw.trim() : "";
}

function normalizeSrImageAndUrl(obj: Record<string, unknown>): {
  imageUrl?: string;
  url?: string;
} {
  const rawImg =
    obj.urlImagem ??
    obj.URL_IMAGEM ??
    obj.url_imagem ??
    obj.imagem ??
    obj.IMAGEM ??
    obj.foto ??
    obj.img ??
    obj.imageUrl ??
    obj.image ??
    obj.url ??
    obj.url2 ??
    obj.urlImagem2 ??
    "";
  const imgStr = typeof rawImg === "string" ? rawImg.trim() : "";
  let imageUrl = "";
  if (imgStr) {
    if (/^https?:\/\//i.test(imgStr)) {
      imageUrl = imgStr;
    } else if (/\.(?:jpe?g|png|webp|gif|avif)(?:\?.*)?$/i.test(imgStr)) {
      imageUrl = `https://srmoveisatacadao.com.br/imagem/${imgStr.replace(/^\/+/, "")}`;
    }
  }

  const rawUrl =
    obj.permalink ??
    obj.link ??
    (typeof obj.url === "string" && obj.url.startsWith("http") && !obj.url.includes("/imagem/")
      ? obj.url
      : "");
  const url = typeof rawUrl === "string" && rawUrl.trim().startsWith("http") ? rawUrl.trim() : "";

  return {
    ...(imageUrl ? { imageUrl } : {}),
    ...(url ? { url } : {}),
  };
}

function isLikelySrProductObject(obj: Record<string, unknown>): boolean {
  const name = getSrName(obj);
  if (name.length < 3 || name.length > 200) return false;

  const hasIdOrSku = [
    "REFERENCIA",
    "referencia",
    "COD_BARRA",
    "codBarra",
    "AUTONUMERO",
    "autonumero",
    "codigo",
    "CODIGO",
    "cod",
    "sku",
    "ref",
    "id",
    "ID",
  ].some((k) => obj[k] != null && String(obj[k]).trim() !== "");

  const hasImage = [
    "urlImagem",
    "URL_IMAGEM",
    "url_imagem",
    "imagem",
    "IMAGEM",
    "foto",
    "img",
    "image",
    "imageUrl",
    "url",
  ].some((k) => typeof obj[k] === "string" && String(obj[k]).trim() !== "");

  const hasStock = [
    "QTDE",
    "qtde",
    "saldo",
    "SALDO",
    "estoque",
    "ESTOQUE",
    "quantidade",
    "qtd",
    "disponivel",
    "ativo",
    "status",
    "situacao",
    "disponibilidade",
    "availability",
  ].some((k) => k in obj);

  return hasIdOrSku || hasImage || hasStock;
}

const PLACEHOLDER_SR_REFS = new Set([
  "0",
  "00",
  "000",
  "0000",
  "s/r",
  "sr",
  "semref",
  "na",
  "n/a",
  "null",
  "undefined",
]);

function cleanSrRef(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  const lower = value.toLowerCase().replace(/\s+/g, "");
  if (lower === "." || lower === "-" || PLACEHOLDER_SR_REFS.has(lower)) return "";
  if (/^0+$/.test(lower)) return "";
  return value;
}

function walkSrPayload(
  node: unknown,
  out: RemoteSupplierItem[],
  visited: Set<object>,
  depth: number,
) {
  if (depth > 8 || node == null || typeof node !== "object") return;
  if (visited.has(node)) return;
  visited.add(node);

  if (Array.isArray(node)) {
    const objectEntries = node.filter(
      (entry): entry is Record<string, unknown> =>
        Boolean(entry) && typeof entry === "object" && !Array.isArray(entry),
    );
    if (objectEntries.length > 0 && objectEntries.every(isLikelySrProductObject)) {
      for (const obj of objectEntries) {
        const name = getSrName(obj);
        const refVal = cleanSrRef(
          obj.REFERENCIA ??
            obj.referencia ??
            obj.sku ??
            obj.codigo ??
            obj.CODIGO ??
            obj.cod ??
            obj.ref,
        );
        const barcodeVal = cleanSrRef(obj.COD_BARRA ?? obj.codBarra);
        const idVal = cleanSrRef(obj.AUTONUMERO ?? obj.autonumero ?? obj.id ?? obj.ID);
        const { imageUrl, url } = normalizeSrImageAndUrl(obj);
        const { availability, rawStatusText } = classifySrAvailability(obj);

        const sku = refVal || barcodeVal;
        const references = [...new Set([refVal, barcodeVal, idVal].filter(Boolean))];
        out.push({
          ...(idVal ? { externalId: idVal } : {}),
          ...(sku ? { sku } : {}),
          references,
          name,
          ...(url ? { url } : {}),
          ...(imageUrl ? { imageUrl } : {}),
          availability,
          ...(rawStatusText ? { rawStatusText } : {}),
        });
      }
      return;
    }

    for (const entry of node) walkSrPayload(entry, out, visited, depth + 1);
    return;
  }

  for (const value of Object.values(node as Record<string, unknown>)) {
    if (value && typeof value === "object") {
      walkSrPayload(value, out, visited, depth + 1);
    }
  }
}

export function parseSrMoveisRecords(payload: unknown): RemoteSupplierItem[] {
  const rawItems: RemoteSupplierItem[] = [];
  walkSrPayload(payload, rawItems, new Set<object>(), 0);

  const deduped = new Map<string, RemoteSupplierItem>();
  for (const item of rawItems) {
    const imgKey = extractImageFileKey(item.imageUrl);
    const key = item.externalId
      ? `id:${item.externalId}`
      : item.sku
        ? `sku:${normalizeToken(item.sku)}`
        : imgKey
          ? `img:${imgKey}`
          : `name:${normalizeText(item.name)}`;
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, item);
    } else if (item.availability === "disponivel" && existing.availability !== "disponivel") {
      deduped.set(key, { ...existing, ...item, availability: "disponivel" });
    } else if (existing.availability === "unknown" && item.availability === "esgotado") {
      deduped.set(key, { ...existing, ...item, availability: "esgotado" });
    }
  }
  return [...deduped.values()];
}

// ---------------------------------------------------------------------------
// Matching & Safety-Brake Planner (Policy A1)
// ---------------------------------------------------------------------------

function buildRemoteIndex(remoteItems: readonly RemoteSupplierItem[]) {
  const byGlideRow = new Map<string, RemoteSupplierItem[]>();
  const byRef = new Map<string, RemoteSupplierItem[]>();
  const byUrl = new Map<string, RemoteSupplierItem[]>();
  const byImg = new Map<string, RemoteSupplierItem[]>();
  const byName = new Map<string, RemoteSupplierItem[]>();

  const push = (map: Map<string, RemoteSupplierItem[]>, key: string, item: RemoteSupplierItem) => {
    if (!key) return;
    const bucket = map.get(key) ?? [];
    bucket.push(item);
    map.set(key, bucket);
  };

  for (const item of remoteItems) {
    const glideIds = new Set<string>();
    const urlRowId = extractGlideRowId(item.url);
    if (urlRowId) glideIds.add(urlRowId);
    if (item.externalId && item.externalId.length >= 10) glideIds.add(item.externalId.trim());
    for (const rawRef of item.references ?? []) {
      const cleanRef = rawRef.trim();
      if (/^[A-Za-z0-9._-]{14,36}$/.test(cleanRef) && !/^TROP/i.test(cleanRef)) {
        glideIds.add(cleanRef);
      }
    }
    for (const rowId of glideIds) push(byGlideRow, rowId, item);

    const refs = new Set<string>();
    for (const rawRef of [item.sku, item.externalId, ...(item.references ?? [])]) {
      for (const token of extractReferenceTokens(rawRef)) refs.add(token);
    }
    for (const token of refs) push(byRef, token, item);

    const urlKey = normalizeUrlKey(item.url);
    if (urlKey) push(byUrl, urlKey, item);

    const imgKey = extractImageFileKey(item.imageUrl);
    if (imgKey) push(byImg, imgKey, item);

    const nameKey = normalizeText(item.name);
    if (nameKey) push(byName, nameKey, item);
  }

  return { byGlideRow, byRef, byUrl, byImg, byName };
}

function pickBestRemoteCandidate(candidates: readonly RemoteSupplierItem[]): RemoteSupplierItem {
  if (candidates.length === 1) return candidates[0];
  const explicitIn = candidates.find((c) => c.availability === "disponivel");
  if (explicitIn) return explicitIn;
  const explicitOut = candidates.find((c) => c.availability === "esgotado");
  if (explicitOut) return explicitOut;
  return candidates[0];
}

function matchStoreProductToRemote(
  product: StockMonitorProduct,
  remoteItems: readonly RemoteSupplierItem[],
  index: ReturnType<typeof buildRemoteIndex>,
): { item: RemoteSupplierItem; reason: string } | null {
  // 1. Exact Glide row ID from /r/<rowId>
  for (const rawUrl of [product.url_fornecedor, product.fonte_preco]) {
    const rowId = extractGlideRowId(rawUrl);
    if (!rowId) continue;
    const candidates = index.byGlideRow.get(rowId);
    if (candidates?.length) {
      return {
        item: pickBestRemoteCandidate(candidates),
        reason: `ID Glide (${rowId.slice(0, 8)}…)`,
      };
    }
  }

  // 2. SKU / reference tokens (including slug numeric suffix e.g. alpoim-9169)
  const storeRefs = new Set<string>();
  for (const token of extractReferenceTokens(product.sku)) storeRefs.add(token);
  for (const token of extractReferenceTokens(product.slug)) storeRefs.add(token);
  for (const token of extractReferenceTokens(product.id)) {
    if (/^\d{3,}$/.test(token)) storeRefs.add(token);
  }
  for (const token of storeRefs) {
    const candidates = index.byRef.get(token);
    if (candidates?.length) {
      return {
        item: pickBestRemoteCandidate(candidates),
        reason: `SKU/referência (${token})`,
      };
    }
  }

  // 3. Normalized supplier URL
  for (const rawUrl of [product.url_fornecedor, product.fonte_preco]) {
    const urlKey = normalizeUrlKey(rawUrl);
    if (!urlKey) continue;
    const candidates = index.byUrl.get(urlKey);
    if (candidates?.length) {
      return { item: pickBestRemoteCandidate(candidates), reason: "URL do fornecedor" };
    }
  }

  // 3. Normalized image filename
  const imgKey = extractImageFileKey(product.url_imagem);
  if (imgKey) {
    const candidates = index.byImg.get(imgKey);
    if (candidates?.length) {
      return { item: pickBestRemoteCandidate(candidates), reason: "Imagem do fornecedor" };
    }
  }

  // 4. Exact normalized name
  const nameKey = normalizeText(product.nome);
  if (nameKey) {
    const candidates = index.byName.get(nameKey);
    if (candidates?.length) {
      return { item: pickBestRemoteCandidate(candidates), reason: "Nome exato" };
    }
  }

  // 5. Unique significant-word subset match
  if (nameKey.length >= 8) {
    const queryWords = significantWords(product.nome);
    if (queryWords.length >= 2) {
      const candidates = remoteItems.filter((item) => {
        const remoteName = normalizeText(item.name);
        if (remoteName.includes(nameKey)) return true;
        const remoteWords = new Set(significantWords(item.name));
        return queryWords.every((word) => remoteWords.has(word));
      });
      if (candidates.length === 1) {
        return { item: candidates[0], reason: "Nome aproximado único" };
      }
    }
  }

  return null;
}

export function planSupplierStockSync(params: {
  supplier: string;
  storeProducts: readonly StockMonitorProduct[];
  remoteItems: readonly RemoteSupplierItem[];
  safety?: SafetyBrakeOptions;
}): SupplierSyncPlan {
  const { supplier, storeProducts, remoteItems, safety } = params;
  const storeCount = storeProducts.length;
  const remoteCount = remoteItems.length;

  const emptyCounts = {
    toDisponivel: 0,
    toEsgotado: 0,
    toRevisar: 0,
    unchanged: storeCount,
  };

  if (storeCount === 0) {
    return {
      supplier,
      remoteCount,
      storeCount: 0,
      matchedCount: 0,
      matchRate: 1,
      missingCount: 0,
      disappearedRatio: 0,
      aborted: false,
      abortReason: null,
      updates: [],
      missingStoreIds: [],
      counts: emptyCounts,
    };
  }

  const defaultMinRemote =
    storeCount >= 4 ? Math.min(10, Math.max(1, Math.floor(storeCount * 0.25))) : 1;
  const minRemoteItems = safety?.minRemoteItems ?? defaultMinRemote;
  const minMatchRate = safety?.minMatchRate ?? 0.15;
  const maxDisappearedRatio = safety?.maxDisappearedRatio ?? 0.45;
  const treatUnknownAsAvailable = safety?.treatUnknownAsAvailable !== false;

  if (remoteCount < minRemoteItems) {
    return {
      supplier,
      remoteCount,
      storeCount,
      matchedCount: 0,
      matchRate: 0,
      missingCount: storeCount,
      disappearedRatio: 1,
      aborted: true,
      abortReason: `Trava de segurança: portal retornou poucos itens (${remoteCount}) para ${storeCount} produtos cadastrados.`,
      updates: [],
      missingStoreIds: [],
      counts: emptyCounts,
    };
  }

  const index = buildRemoteIndex(remoteItems);
  const updates: SupplierSyncUpdate[] = [];
  const missingStoreIds: string[] = [];
  let matchedCount = 0;
  let nonOutCount = 0;
  let nonOutMissingCount = 0;
  const counts = { toDisponivel: 0, toEsgotado: 0, toRevisar: 0, unchanged: 0 };

  for (const product of storeProducts) {
    const currentStatus = normalizeStockStatus(product.status_estoque);
    if (currentStatus !== "esgotado") nonOutCount++;

    const match = matchStoreProductToRemote(product, remoteItems, index);
    if (!match) {
      missingStoreIds.push(product.id);
      if (currentStatus === "esgotado") {
        counts.unchanged++;
      } else {
        nonOutMissingCount++;
        if (currentStatus === "revisar") {
          counts.unchanged++;
        } else {
          counts.toRevisar++;
          updates.push({
            id: product.id,
            nome: product.nome,
            currentStatus,
            nextStatus: "revisar",
            reason: "Ausente do catálogo atual do fornecedor",
          });
        }
      }
      continue;
    }

    matchedCount++;
    const remoteAvail = match.item.availability;
    let nextStatus: ProductStockStatus | null = null;
    if (remoteAvail === "esgotado") {
      nextStatus = "esgotado";
    } else if (remoteAvail === "disponivel" || treatUnknownAsAvailable) {
      nextStatus = "disponivel";
    }

    if (!nextStatus || nextStatus === currentStatus) {
      counts.unchanged++;
      continue;
    }

    if (nextStatus === "esgotado") counts.toEsgotado++;
    else if (nextStatus === "disponivel") counts.toDisponivel++;

    const detail = match.item.rawStatusText ? ` (${match.item.rawStatusText})` : "";
    updates.push({
      id: product.id,
      nome: product.nome,
      currentStatus,
      nextStatus,
      reason:
        nextStatus === "esgotado"
          ? `Sem estoque no fornecedor via ${match.reason}${detail}`
          : `Confirmado no fornecedor via ${match.reason}${detail}`,
    });
  }

  const matchRate = matchedCount / storeCount;
  const disappearedRatio = nonOutCount > 0 ? nonOutMissingCount / nonOutCount : 0;

  if (storeCount >= 10 && matchRate < minMatchRate) {
    return {
      supplier,
      remoteCount,
      storeCount,
      matchedCount,
      matchRate,
      missingCount: missingStoreIds.length,
      disappearedRatio,
      aborted: true,
      abortReason: `Trava de segurança: taxa de correspondência muito baixa (${Math.round(matchRate * 100)}%). Possível mudança de layout no portal.`,
      updates: [],
      missingStoreIds,
      counts: emptyCounts,
    };
  }

  if (nonOutCount >= 10 && disappearedRatio > maxDisappearedRatio) {
    return {
      supplier,
      remoteCount,
      storeCount,
      matchedCount,
      matchRate,
      missingCount: missingStoreIds.length,
      disappearedRatio,
      aborted: true,
      abortReason: `Trava de segurança: ${Math.round(disappearedRatio * 100)}% dos produtos ativos sumiram de uma vez. Nenhuma alteração aplicada.`,
      updates: [],
      missingStoreIds,
      counts: emptyCounts,
    };
  }

  return {
    supplier,
    remoteCount,
    storeCount,
    matchedCount,
    matchRate,
    missingCount: missingStoreIds.length,
    disappearedRatio,
    aborted: false,
    abortReason: null,
    updates,
    missingStoreIds,
    counts,
  };
}
