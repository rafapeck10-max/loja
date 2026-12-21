import { formatBRL, MAX_INSTALLMENTS, WHATSAPP_NUMBER } from "./constants.ts";
import { cardQuote } from "./payment.ts";
import { SITE_URL } from "./site-metadata.ts";

export interface SavedProductSnapshot {
  id: string;
  slug: string;
  nome: string;
  categoria: string;
  imagem_url: string;
  preco_novo: number;
  preco_antigo: number;
}

export const RECENTLY_VIEWED_KEY = "mobi:recently-viewed:v1";
export const FAVORITES_KEY = "mobi:favorites:v1";

export function toProductSnapshot(product: SavedProductSnapshot): SavedProductSnapshot {
  return {
    id: product.id,
    slug: product.slug,
    nome: product.nome,
    categoria: product.categoria,
    imagem_url: product.imagem_url,
    preco_novo: product.preco_novo,
    preco_antigo: product.preco_antigo,
  };
}

function isValidSnapshot(value: unknown): value is SavedProductSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    Boolean(item.id.trim()) &&
    typeof item.slug === "string" &&
    Boolean(item.slug.trim()) &&
    typeof item.nome === "string" &&
    Boolean(item.nome.trim()) &&
    typeof item.categoria === "string" &&
    typeof item.imagem_url === "string" &&
    typeof item.preco_novo === "number" &&
    Number.isFinite(item.preco_novo) &&
    item.preco_novo > 0 &&
    typeof item.preco_antigo === "number" &&
    Number.isFinite(item.preco_antigo)
  );
}

export function upsertRecentProduct(
  list: readonly SavedProductSnapshot[],
  item: SavedProductSnapshot,
  max = 8,
): SavedProductSnapshot[] {
  const snapshot = toProductSnapshot(item);
  if (!isValidSnapshot(snapshot)) return [...list];
  return [snapshot, ...list.filter((entry) => entry.id !== snapshot.id)].slice(0, max);
}

export function toggleFavoriteProduct(
  list: readonly SavedProductSnapshot[],
  item: SavedProductSnapshot,
  max = 20,
): SavedProductSnapshot[] {
  if (list.some((entry) => entry.id === item.id)) {
    return list.filter((entry) => entry.id !== item.id);
  }
  const snapshot = toProductSnapshot(item);
  if (!isValidSnapshot(snapshot)) return [...list];
  return [snapshot, ...list].slice(0, max);
}

function readSnapshotList(key: string): SavedProductSnapshot[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isValidSnapshot) : [];
  } catch {
    return [];
  }
}

function writeSnapshotList(key: string, items: readonly SavedProductSnapshot[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Storefront remains usable when browser storage is unavailable.
  }
}

export const readRecentlyViewed = () => readSnapshotList(RECENTLY_VIEWED_KEY);
export const writeRecentlyViewed = (items: readonly SavedProductSnapshot[]) =>
  writeSnapshotList(RECENTLY_VIEWED_KEY, items);

export const readFavorites = () => readSnapshotList(FAVORITES_KEY);
export const writeFavorites = (items: readonly SavedProductSnapshot[]) =>
  writeSnapshotList(FAVORITES_KEY, items);

export function buildFavoritesWhatsappMessage(
  items: readonly SavedProductSnapshot[],
  options?: { forMobi?: boolean; siteUrl?: string },
): string {
  const forMobi = options?.forMobi ?? false;
  const baseUrl = (options?.siteUrl ?? SITE_URL).replace(/\/+$/, "");
  const header = forMobi
    ? "Olá, Mobi! Salvei estes móveis e queria ajuda para escolher e confirmar entrega:"
    : "Olha os móveis que separei na Mobi (pagamento só na entrega e frete grátis na região):";
  const lines = [header, ""];
  items.forEach((item, index) => {
    const quote = cardQuote(item.preco_novo, MAX_INSTALLMENTS);
    lines.push(
      `${index + 1}. ${item.nome} — ${formatBRL(item.preco_novo)} no Pix (ou ${quote.count}x de ${formatBRL(quote.approximateInstallment)}, total ${formatBRL(quote.total)})`,
    );
    lines.push(`${baseUrl}/produto/${encodeURIComponent(item.slug)}`);
  });
  return lines.join("\n");
}

export function buildFavoritesMobiWhatsappUrl(
  items: readonly SavedProductSnapshot[],
  siteUrl?: string,
): string {
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(
    buildFavoritesWhatsappMessage(items, { forMobi: true, siteUrl }),
  )}`;
}

export function buildFavoritesShareWhatsappUrl(
  items: readonly SavedProductSnapshot[],
  siteUrl?: string,
): string {
  return `https://wa.me/?text=${encodeURIComponent(
    buildFavoritesWhatsappMessage(items, { forMobi: false, siteUrl }),
  )}`;
}
