export type ProductStockStatus = "nao_verificado" | "disponivel" | "esgotado" | "revisar";

export interface StockMonitorProduct {
  id: string;
  nome: string;
  slug?: string | null;
  sku?: string | null;
  fornecedor?: string | null;
  url_fornecedor?: string | null;
  fonte_preco?: string | null;
  status_estoque?: string | null;
  estoque_atualizado_em?: string | null;
  estoque_fonte?: string | null;
  vendas_ultimos_30_dias?: number | null;
  preco_atacado?: number | null;
  preco_atual?: number | null;
  url_imagem?: string | null;
}

export type SupplierPortalMode = "public_or_login" | "glide" | "login_portal";

export interface SupplierPortalInfo {
  url: string;
  mode: SupplierPortalMode;
  note: string;
}

/** Public portal links only — NEVER store distributor credentials in source code. */
export const SUPPLIER_PORTAL_LINKS: Readonly<Record<string, SupplierPortalInfo>> = {
  "Alpoim Distribuidora": {
    url: "https://alpoimdistribuidora.com.br/",
    mode: "public_or_login",
    note: "Site WooCommerce — aceita verificação automática de links públicos e conferência por lista.",
  },
  "Tropical Móveis": {
    url: "https://tropicalmoveis.glide.page/dl/da19fa",
    mode: "glide",
    note: "Catálogo Glide (app no navegador) — use conferência por lista/raspagem ou fila assistida.",
  },
  "SR Móveis Atacadão": {
    url: "https://srmoveisatacadao.com.br/novomilenio26/",
    mode: "login_portal",
    note: "Portal com login no seu navegador — use fila assistida (abrir no portal) ou colar lista.",
  },
};

export function resolveSupplierPortalInfo(
  supplierName: string | null | undefined,
): SupplierPortalInfo | null {
  const key = String(supplierName ?? "").trim();
  if (!key) return null;
  if (key in SUPPLIER_PORTAL_LINKS) return SUPPLIER_PORTAL_LINKS[key];
  const normalized = normalizeText(key);
  if (normalized.includes("alpoim")) return SUPPLIER_PORTAL_LINKS["Alpoim Distribuidora"];
  if (normalized.includes("tropical")) return SUPPLIER_PORTAL_LINKS["Tropical Móveis"];
  if (normalized.includes("sr moveis") || normalized.includes("sr atacadao")) {
    return SUPPLIER_PORTAL_LINKS["SR Móveis Atacadão"];
  }
  return null;
}

export function normalizeStockStatus(value: unknown): ProductStockStatus {
  if (value === "disponivel" || value === "esgotado" || value === "revisar") return value;
  return "nao_verificado";
}

export function filterAvailableCatalogProducts<T extends { status_estoque?: string | null }>(
  products: readonly T[],
): T[] {
  return products.filter((product) => product.status_estoque !== "esgotado");
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeSkuToken(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function normalizeUrlKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.hostname.toLowerCase()}${pathname.toLowerCase()}`;
  } catch {
    return "";
  }
}

export function isAllowedSupplierCheckUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    return false;
  }
  if (host === "0.0.0.0") return false;
  if (host.includes(":")) {
    if (
      host === "::1" ||
      host === "::" ||
      host.startsWith("fe80:") ||
      host.startsWith("::ffff:") ||
      /^f[cd][0-9a-f]{2}:/i.test(host)
    ) {
      return false;
    }
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127 || a === 10 || a === 0) return false;
    if (a === 192 && b === 168) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
  }
  return true;
}

export function isGlideHostname(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "glide.page" || host.endsWith(".glide.page");
  } catch {
    return false;
  }
}

export type SupplierUrlCheckOutcome =
  "disponivel" | "esgotado" | "manual_portal" | "requires_login" | "inconclusive";

export interface SupplierUrlCheckResult {
  id: string;
  url: string;
  outcome: SupplierUrlCheckOutcome;
  confidence: "high" | "medium" | "low";
  reason: string;
  httpStatus: number | null;
}

const ANTI_BOT_PATTERN =
  /cf-browser-verification|just a moment|attention required|captcha|challenge-platform/i;

const LOGIN_PATH_PATTERN = /\/(?:minha-conta|login|entrar|signin|auth)\b/i;

const HTML_OUT_OF_STOCK_PATTERN =
  /class=["'][^"']*\b(?:out-of-stock|outofstock|sold-out|produto-indisponivel|produto-esgotado)\b/i;

const TEXT_OUT_OF_STOCK_PATTERN =
  /\b(?:fora de estoque|produto indispon[ií]vel|produto esgotado|avise-me quando chegar|sem estoque no momento|indispon[ií]vel no momento|temporariamente indispon[ií]vel)\b/i;

const HTML_IN_STOCK_CLASS_PATTERN = /class=["'][^"']*\b(?:in-stock|instock)\b/i;

const ADD_TO_CART_ENABLED_PATTERN = /single_add_to_cart_button(?![^>]*\bdisabled\b)/i;

const TEXT_IN_STOCK_PATTERN = /\b(?:em estoque|dispon[ií]vel em estoque|adicionar ao carrinho)\b/i;

function extractJsonLdAvailabilitySignals(html: string): {
  hasProductSchema: boolean;
  inStock: boolean;
  outOfStock: boolean;
} {
  const scripts = html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  let hasProductSchema = false;
  let inStock = false;
  let outOfStock = false;
  for (const match of scripts) {
    const content = match[1] ?? "";
    if (/"@type"\s*:\s*(?:\[[^\]]*"Product"|"\s*Product\s*")/i.test(content)) {
      hasProductSchema = true;
    }
    const availMatches = content.matchAll(/"availability"\s*:\s*"([^"]+)"/gi);
    for (const avail of availMatches) {
      const value = avail[1] ?? "";
      if (/OutOfStock|SoldOut|Discontinued/i.test(value)) outOfStock = true;
      else if (/InStock/i.test(value)) inStock = true;
    }
  }
  return { hasProductSchema, inStock, outOfStock };
}

export function classifySupplierPageResponse(params: {
  url: string;
  finalUrl?: string;
  httpStatus: number | null;
  html?: string;
  errorMessage?: string;
}): Omit<SupplierUrlCheckResult, "id" | "url"> {
  const { url, finalUrl, httpStatus, html = "", errorMessage } = params;
  if (isGlideHostname(url) || isGlideHostname(finalUrl)) {
    return {
      outcome: "manual_portal",
      confidence: "high",
      reason:
        "Catálogo Glide (carregado no navegador) — use conferência por lista ou fila assistida.",
      httpStatus,
    };
  }
  if (errorMessage) {
    return {
      outcome: "inconclusive",
      confidence: "low",
      reason: `Erro de conexão: ${errorMessage}`,
      httpStatus,
    };
  }
  if (httpStatus === 404 || httpStatus === 410) {
    return {
      outcome: "esgotado",
      confidence: "high",
      reason: `Página indisponível no fornecedor (HTTP ${httpStatus}).`,
      httpStatus,
    };
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return {
      outcome: "requires_login",
      confidence: "medium",
      reason: `Acesso restrito no fornecedor (HTTP ${httpStatus}).`,
      httpStatus,
    };
  }
  if (httpStatus == null || httpStatus >= 400) {
    return {
      outcome: "inconclusive",
      confidence: "low",
      reason: `Fornecedor respondeu HTTP ${httpStatus ?? "sem status"}.`,
      httpStatus,
    };
  }

  if (ANTI_BOT_PATTERN.test(html)) {
    return {
      outcome: "inconclusive",
      confidence: "low",
      reason: "Proteção antibot detectada no fornecedor — confira manualmente pelo link.",
      httpStatus,
    };
  }

  const schemaSignals = extractJsonLdAvailabilitySignals(html);
  const htmlOut = HTML_OUT_OF_STOCK_PATTERN.test(html) || TEXT_OUT_OF_STOCK_PATTERN.test(html);
  const htmlIn =
    HTML_IN_STOCK_CLASS_PATTERN.test(html) ||
    ADD_TO_CART_ENABLED_PATTERN.test(html) ||
    TEXT_IN_STOCK_PATTERN.test(html);

  const hasPasswordInput = /<input[^>]+type=["']password["']/i.test(html);
  const redirectedToLogin = Boolean(finalUrl && LOGIN_PATH_PATTERN.test(finalUrl));
  if (
    redirectedToLogin ||
    (hasPasswordInput &&
      !schemaSignals.hasProductSchema &&
      !ADD_TO_CART_ENABLED_PATTERN.test(html) &&
      !HTML_OUT_OF_STOCK_PATTERN.test(html))
  ) {
    return {
      outcome: "requires_login",
      confidence: "medium",
      reason:
        "Página exige login no portal do fornecedor — confira pelo navegador ou cole uma lista.",
      httpStatus,
    };
  }

  if (schemaSignals.outOfStock && !schemaSignals.inStock) {
    return {
      outcome: "esgotado",
      confidence: "high",
      reason: "Dados estruturados (JSON-LD) indicam produto esgotado/indisponível.",
      httpStatus,
    };
  }
  if (schemaSignals.inStock && !schemaSignals.outOfStock && !htmlOut) {
    return {
      outcome: "disponivel",
      confidence: "high",
      reason: "Dados estruturados (JSON-LD) indicam produto em estoque.",
      httpStatus,
    };
  }
  if (htmlOut && !htmlIn) {
    return {
      outcome: "esgotado",
      confidence: "medium",
      reason: "Página exibe sinal de produto indisponível/esgotado.",
      httpStatus,
    };
  }
  if (htmlIn && !htmlOut) {
    return {
      outcome: "disponivel",
      confidence: "medium",
      reason: "Página exibe sinal de estoque/botão de compra ativo.",
      httpStatus,
    };
  }
  return {
    outcome: "inconclusive",
    confidence: "low",
    reason: "Não foi possível confirmar automaticamente — confira pelo link.",
    httpStatus,
  };
}

export type StockListMode = "mark_out" | "active_catalog";

export interface StockListUpdateProposal {
  id: string;
  currentStatus: ProductStockStatus;
  nextStatus: ProductStockStatus;
  reason: string;
}

export interface StockListReconciliation {
  proposedUpdates: StockListUpdateProposal[];
  matchedIds: string[];
  missingIds: string[];
  unmatchedEntries: string[];
}

interface ParsedStockEntry {
  raw: string;
  sku?: string;
  url?: string;
  name?: string;
  availability?: "disponivel" | "esgotado" | null;
}

function classifyTextAvailability(raw: unknown): "disponivel" | "esgotado" | null {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  if (/indispon[ií]vel|esgotad|outofstock|out of stock|sold out|sem estoque|zero/i.test(value)) {
    return "esgotado";
  }
  if (/\bdispon[ií]vel\b|\binstock\b|\bin stock\b|em estoque|ativo/i.test(value)) {
    return "disponivel";
  }
  return null;
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseJsonEntry(item: unknown): ParsedStockEntry | null {
  if (typeof item === "string") {
    const trimmed = item.trim();
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) return { raw: trimmed, url: trimmed };
    return { raw: trimmed, sku: trimmed, name: trimmed };
  }
  if (!item || typeof item !== "object") return null;
  const obj = item as Record<string, unknown>;
  const sku = String(obj.sku ?? obj.reference ?? obj.referencia ?? obj.codigo ?? "").trim();
  const url = String(obj.url ?? obj.product_url ?? obj.source_url ?? obj.link ?? "").trim();
  const name = String(obj.name ?? obj.nome ?? obj.title ?? obj.produto ?? "").trim();
  const rawAvail = Array.isArray(obj.availability)
    ? obj.availability.join(" ")
    : (obj.availability ?? obj.status ?? obj.estoque ?? obj.disponibilidade);
  const availability = classifyTextAvailability(rawAvail);
  const raw = name || sku || url;
  if (!raw) return null;
  return {
    raw,
    ...(sku ? { sku } : {}),
    ...(url ? { url } : {}),
    ...(name ? { name } : {}),
    availability,
  };
}

function parseStockInput(rawInput: string): ParsedStockEntry[] {
  const trimmed = rawInput.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map(parseJsonEntry)
          .filter((entry): entry is ParsedStockEntry => Boolean(entry));
      }
    } catch {
      // Fall through to line-by-line parsing if malformed JSON
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("//"));
  if (!lines.length) return [];

  if (lines.every((line) => line.startsWith("{") && line.endsWith("}"))) {
    const entries: ParsedStockEntry[] = [];
    for (const line of lines) {
      try {
        const entry = parseJsonEntry(JSON.parse(line));
        if (entry) entries.push(entry);
      } catch {
        entries.push({ raw: line, name: line, sku: line });
      }
    }
    return entries;
  }

  const first = lines[0];
  const delimiter = ["\t", ";", ","].find((candidate) => first.includes(candidate));
  if (delimiter) {
    const headerCells = splitDelimitedLine(first, delimiter).map((cell) => normalizeText(cell));
    const skuIdx = headerCells.findIndex((h) =>
      ["sku", "ref", "referencia", "codigo", "cod"].includes(h),
    );
    const urlIdx = headerCells.findIndex((h) =>
      ["url", "link", "url fornecedor", "source url", "product url"].includes(h),
    );
    const nameIdx = headerCells.findIndex((h) =>
      ["nome", "produto", "name", "title", "titulo", "descricao"].includes(h),
    );
    const statusIdx = headerCells.findIndex((h) =>
      ["status", "estoque", "disponibilidade", "availability"].includes(h),
    );
    const hasHeader = skuIdx >= 0 || urlIdx >= 0 || nameIdx >= 0 || statusIdx >= 0;
    const dataLines = hasHeader ? lines.slice(1) : lines;

    return dataLines.flatMap((line) => {
      const cells = splitDelimitedLine(line, delimiter);
      if (!cells.some(Boolean)) return [];
      if (hasHeader) {
        const sku = skuIdx >= 0 ? (cells[skuIdx] ?? "") : "";
        const url = urlIdx >= 0 ? (cells[urlIdx] ?? "") : "";
        const name = nameIdx >= 0 ? (cells[nameIdx] ?? "") : "";
        const availability = statusIdx >= 0 ? classifyTextAvailability(cells[statusIdx]) : null;
        if (!sku && !url && !name) return [];
        return [
          {
            raw: line,
            ...(sku ? { sku } : {}),
            ...(url ? { url } : {}),
            ...(name ? { name } : {}),
            availability,
          },
        ];
      }
      const detectedUrl = cells.find((cell) => /^https?:\/\//i.test(cell));
      return [
        {
          raw: line,
          ...(detectedUrl ? { url: detectedUrl } : {}),
          sku: cells[0],
          name: cells[0],
        },
      ];
    });
  }

  return lines.map((line) => {
    if (/^https?:\/\//i.test(line)) return { raw: line, url: line };
    return { raw: line, sku: line, name: line };
  });
}

function skuKeysForProduct(product: StockMonitorProduct): Set<string> {
  const keys = new Set<string>();
  const rawSku = String(product.sku ?? "").trim();
  if (rawSku) {
    const full = normalizeSkuToken(rawSku);
    if (full) keys.add(full);
    for (const part of rawSku.split(/[|/;,]+/)) {
      const token = normalizeSkuToken(part);
      if (token.length >= 2) keys.add(token);
    }
  }
  const slug = String(product.slug ?? "").trim();
  const suffixMatch = slug.match(/-(\d{3,})$/);
  if (suffixMatch) keys.add(suffixMatch[1]);
  return keys;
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
]);

function significantWords(value: string): string[] {
  return normalizeText(value)
    .split(" ")
    .filter((word) => word.length >= 2 && !MATCH_STOP_WORDS.has(word));
}

export function reconcileStockList(params: {
  products: readonly StockMonitorProduct[];
  rawInput: string;
  mode: StockListMode;
  missingStatus?: "revisar" | "esgotado";
}): StockListReconciliation {
  const { products, rawInput, mode, missingStatus = "revisar" } = params;
  const entries = parseStockInput(rawInput);

  const skuIndex = new Map<string, StockMonitorProduct[]>();
  const urlIndex = new Map<string, StockMonitorProduct[]>();
  const exactNameIndex = new Map<string, StockMonitorProduct[]>();

  for (const product of products) {
    for (const skuKey of skuKeysForProduct(product)) {
      const bucket = skuIndex.get(skuKey) ?? [];
      bucket.push(product);
      skuIndex.set(skuKey, bucket);
    }
    for (const rawUrl of [product.url_fornecedor, product.fonte_preco]) {
      const urlKey = rawUrl ? normalizeUrlKey(rawUrl) : "";
      if (!urlKey) continue;
      const bucket = urlIndex.get(urlKey) ?? [];
      bucket.push(product);
      urlIndex.set(urlKey, bucket);
    }
    const nameKey = normalizeText(product.nome);
    if (nameKey) {
      const bucket = exactNameIndex.get(nameKey) ?? [];
      bucket.push(product);
      exactNameIndex.set(nameKey, bucket);
    }
  }

  const matchedMap = new Map<
    string,
    {
      product: StockMonitorProduct;
      reason: string;
      availability?: "disponivel" | "esgotado" | null;
    }
  >();
  const unmatchedEntries: string[] = [];

  for (const entry of entries) {
    let matches: StockMonitorProduct[] = [];
    let reason = "";

    if (entry.sku) {
      const key = normalizeSkuToken(entry.sku);
      if (key && skuIndex.has(key)) {
        matches = skuIndex.get(key) ?? [];
        reason = `SKU/referência "${entry.sku}"`;
      }
    }
    if (!matches.length && entry.url) {
      const key = normalizeUrlKey(entry.url);
      if (key && urlIndex.has(key)) {
        matches = urlIndex.get(key) ?? [];
        reason = "URL do fornecedor";
      }
    }
    if (!matches.length && entry.name) {
      const nameKey = normalizeText(entry.name);
      if (nameKey && exactNameIndex.has(nameKey)) {
        matches = exactNameIndex.get(nameKey) ?? [];
        reason = `Nome exato "${entry.name}"`;
      } else if (nameKey.length >= 8) {
        const queryWords = significantWords(entry.name);
        if (queryWords.length >= 2) {
          const candidates = products.filter((product) => {
            const productName = normalizeText(product.nome);
            if (productName.includes(nameKey)) return true;
            const productWords = new Set(significantWords(product.nome));
            return queryWords.every((word) => productWords.has(word));
          });
          if (candidates.length === 1) {
            matches = candidates;
            reason = `Nome "${entry.name}"`;
          }
        }
      }
    }

    if (!matches.length) {
      unmatchedEntries.push(entry.raw);
      continue;
    }

    for (const product of matches) {
      matchedMap.set(product.id, {
        product,
        reason,
        availability: entry.availability,
      });
    }
  }

  const proposedUpdates: StockListUpdateProposal[] = [];
  const matchedIds = [...matchedMap.keys()];
  const matchedSet = new Set(matchedIds);
  const missingIds: string[] = [];

  if (mode === "mark_out") {
    for (const { product, reason, availability } of matchedMap.values()) {
      const currentStatus = normalizeStockStatus(product.status_estoque);
      const nextStatus: ProductStockStatus = availability ?? "esgotado";
      if (currentStatus !== nextStatus) {
        proposedUpdates.push({
          id: product.id,
          currentStatus,
          nextStatus,
          reason: `Encontrado na lista (${reason})`,
        });
      }
    }
  } else {
    for (const { product, reason, availability } of matchedMap.values()) {
      const currentStatus = normalizeStockStatus(product.status_estoque);
      const nextStatus: ProductStockStatus = availability ?? "disponivel";
      if (currentStatus !== nextStatus) {
        proposedUpdates.push({
          id: product.id,
          currentStatus,
          nextStatus,
          reason:
            nextStatus === "esgotado"
              ? `Marcado esgotado na tabela (${reason})`
              : `Confirmado na tabela (${reason})`,
        });
      }
    }
    for (const product of products) {
      if (matchedSet.has(product.id)) continue;
      missingIds.push(product.id);
      const currentStatus = normalizeStockStatus(product.status_estoque);
      if (currentStatus !== missingStatus && currentStatus !== "esgotado") {
        proposedUpdates.push({
          id: product.id,
          currentStatus,
          nextStatus: missingStatus,
          reason: "Ausente da lista ativa enviada",
        });
      }
    }
  }

  return {
    proposedUpdates,
    matchedIds,
    missingIds,
    unmatchedEntries,
  };
}

export interface SupplierStockSummary {
  key: string;
  label: string;
  total: number;
  disponivel: number;
  esgotado: number;
  revisar: number;
  nao_verificado: number;
  stale: number;
  withUrl: number;
  portal: SupplierPortalInfo | null;
}

const STALE_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

export function isStockCheckStale(
  updatedAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!updatedAt) return true;
  const parsed = Date.parse(updatedAt);
  if (!Number.isFinite(parsed)) return true;
  return nowMs - parsed > STALE_DAYS_MS;
}

export function summarizeSupplierStock(
  products: readonly StockMonitorProduct[],
  nowMs = Date.now(),
): SupplierStockSummary[] {
  const bySupplier = new Map<string, StockMonitorProduct[]>();
  for (const product of products) {
    const key = product.fornecedor?.trim() || "Sem fornecedor cadastrado";
    const bucket = bySupplier.get(key) ?? [];
    bucket.push(product);
    bySupplier.set(key, bucket);
  }

  const build = (
    key: string,
    label: string,
    items: readonly StockMonitorProduct[],
  ): SupplierStockSummary => {
    let disponivel = 0;
    let esgotado = 0;
    let revisar = 0;
    let nao_verificado = 0;
    let stale = 0;
    let withUrl = 0;
    for (const item of items) {
      const status = normalizeStockStatus(item.status_estoque);
      if (status === "disponivel") disponivel++;
      else if (status === "esgotado") esgotado++;
      else if (status === "revisar") revisar++;
      else nao_verificado++;
      if (status !== "esgotado" && isStockCheckStale(item.estoque_atualizado_em, nowMs)) stale++;
      if ((item.url_fornecedor || item.fonte_preco)?.trim()) withUrl++;
    }
    return {
      key,
      label,
      total: items.length,
      disponivel,
      esgotado,
      revisar,
      nao_verificado,
      stale,
      withUrl,
      portal:
        key === "all" || key === "Sem fornecedor cadastrado"
          ? null
          : resolveSupplierPortalInfo(key),
    };
  };

  const groups = [...bySupplier.entries()]
    .map(([label, items]) => build(label, label, items))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, "pt-BR"));

  return [build("all", "Todos os fornecedores", products), ...groups];
}

export type StockQueueSort = "oldest-checked" | "best-sellers" | "needs-review" | "name";

const STATUS_REVIEW_PRIORITY: Record<ProductStockStatus, number> = {
  revisar: 0,
  nao_verificado: 1,
  disponivel: 2,
  esgotado: 3,
};

export function sortStockQueue<T extends StockMonitorProduct>(
  products: readonly T[],
  sortBy: StockQueueSort,
): T[] {
  const copy = [...products];
  copy.sort((a, b) => {
    if (sortBy === "best-sellers") {
      const salesDiff =
        Number(b.vendas_ultimos_30_dias ?? 0) - Number(a.vendas_ultimos_30_dias ?? 0);
      if (salesDiff !== 0) return salesDiff;
    } else if (sortBy === "needs-review") {
      const statusDiff =
        STATUS_REVIEW_PRIORITY[normalizeStockStatus(a.status_estoque)] -
        STATUS_REVIEW_PRIORITY[normalizeStockStatus(b.status_estoque)];
      if (statusDiff !== 0) return statusDiff;
    } else if (sortBy === "oldest-checked") {
      const aTime = a.estoque_atualizado_em ? Date.parse(a.estoque_atualizado_em) : 0;
      const bTime = b.estoque_atualizado_em ? Date.parse(b.estoque_atualizado_em) : 0;
      const aVal = Number.isFinite(aTime) ? aTime : 0;
      const bVal = Number.isFinite(bTime) ? bTime : 0;
      if (aVal !== bVal) return aVal - bVal;
    }
    return a.nome.localeCompare(b.nome, "pt-BR");
  });
  return copy;
}
