import { publicPriceVariations } from "./public-price-variations";
import { createServerFn } from "@tanstack/react-start";
import { queryOptions } from "@tanstack/react-query";
import { createClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import { CATEGORIES, categoryMatches, getCategory } from "@/lib/constants";
import { rehydrateHomepageSections } from "@/lib/homepage-selection";
import { selectHomepageRoomImages, type HomepageRoomImage } from "@/lib/homepage-room-categories";
import {
  catalogSearchScore,
  cleanCatalogMeasurementText,
  getCatalogDimensionLabel,
  matchesCatalogSearch,
} from "./catalog-search.ts";
import { hasRealReferencePrice } from "./price-reference.ts";
import { productDisplayPrice } from "./product-display-price";
import { productMeasurements } from "./product-measurements.ts";
import { isMissingCurationSchema, readWithOptionalProductColumns } from "./product-schema.ts";

export type ProductStockStatus = "nao_verificado" | "disponivel" | "esgotado" | "revisar";

export function normalizeStockStatus(value: unknown): ProductStockStatus {
  if (value === "disponivel" || value === "esgotado" || value === "revisar") return value;
  return "nao_verificado";
}

export interface Produto {
  id: string;
  nome: string;
  slug: string;
  preco_antigo: number;
  preco_novo: number;
  imagem_url: string;
  categoria: string;
  ordem?: number;
  descricao: string;
  imagens: string[];
  sku: string | null;
  fornecedor: string | null;
  medidas: string | null;
  cores: string[] | null;
  status_estoque?: ProductStockStatus;
  materiais?: string[] | null;
  caracteristicas?: string[] | null;
  width_cm?: number | null;
  height_cm?: number | null;
  depth_closed_cm?: number | null;
  depth_open_cm?: number | null;
  compre_junto_ids: string[];
  parcelas_sem_juros: number;
  variacoes_preco: ProductPriceVariation[];
  created_at: string;
  vitrine_semana_ordem: number | null;
  vitrine_novidade: "automatico" | "incluir" | "ocultar";
  vitrine_sala: "automatico" | "incluir" | "ocultar";
  vitrine_descoberta: boolean;
  vitrine_black_friday?: boolean | null;
  curadoriaDisponivel: boolean;
}

export interface ProductPriceVariation {
  name: string;
  sku: string;
  supplier_price: number | null;
  sale_price: number | null;
}

const PRODUCT_SELECT_BASE =
  "id, nome, slug, preco_antigo, preco_atual, categoria, url_imagem, ordem, descricao, imagens, sku, medidas, cores, status_estoque, vitrine_black_friday, parcelas_sem_juros, variacoes_preco, created_at";
const PRODUCT_SELECT_WITH_BUNDLES = PRODUCT_SELECT_BASE + ", compre_junto_ids";
const PRODUCT_SELECT_CURATION =
  PRODUCT_SELECT_BASE +
  ", vitrine_semana_ordem, vitrine_novidade, vitrine_sala, vitrine_descoberta";
const PRODUCT_SELECT =
  PRODUCT_SELECT_WITH_BUNDLES +
  ", vitrine_semana_ordem, vitrine_novidade, vitrine_sala, vitrine_descoberta";
const HOMEPAGE_CANDIDATE_SELECT_BASE =
  "id, nome, slug, preco_antigo, preco_atual, categoria, url_imagem, ordem, descricao, sku, medidas, cores, status_estoque, vitrine_black_friday, created_at";
const HOMEPAGE_CANDIDATE_SELECT =
  HOMEPAGE_CANDIDATE_SELECT_BASE +
  ", vitrine_semana_ordem, vitrine_novidade, vitrine_sala, vitrine_descoberta";

type BasicPublicProductRow = Pick<
  Database["public"]["Tables"]["produtos"]["Row"],
  | "id"
  | "nome"
  | "slug"
  | "preco_antigo"
  | "preco_atual"
  | "categoria"
  | "url_imagem"
  | "ordem"
  | "descricao"
  | "imagens"
  | "sku"
  | "medidas"
  | "cores"
  | "vitrine_black_friday"
  | "status_estoque"
  | "compre_junto_ids"
  | "parcelas_sem_juros"
  | "variacoes_preco"
  | "created_at"
>;
type PublicProductRow = BasicPublicProductRow &
  Pick<
    Database["public"]["Tables"]["produtos"]["Row"],
    "vitrine_semana_ordem" | "vitrine_novidade" | "vitrine_sala" | "vitrine_descoberta"
  >;
type HomepageCandidateRow = Pick<
  Database["public"]["Tables"]["produtos"]["Row"],
  | "id"
  | "nome"
  | "slug"
  | "preco_antigo"
  | "preco_atual"
  | "categoria"
  | "url_imagem"
  | "ordem"
  | "descricao"
  | "sku"
  | "medidas"
  | "cores"
  | "vitrine_black_friday"
  | "status_estoque"
  | "created_at"
> &
  Partial<
    Pick<
      Database["public"]["Tables"]["produtos"]["Row"],
      "vitrine_semana_ordem" | "vitrine_novidade" | "vitrine_sala" | "vitrine_descoberta"
    >
  >;

export interface HomepageProducts {
  products: Produto[];
  roomImages: HomepageRoomImage[];
  configuration?: import("./home-configuration").HomeConfiguration | null;
  revisionId?: number | null;
  publishedHomePage?: import("./pages-shelves").PublishedHomePage | null;
  sectionIds: {
    discovery: string[];
    weekly: string[];
    new: string[];
    room: string[];
  };
}

function mapProduto(
  row: BasicPublicProductRow &
    Partial<
      Pick<
        Database["public"]["Tables"]["produtos"]["Row"],
        "vitrine_semana_ordem" | "vitrine_novidade" | "vitrine_sala" | "vitrine_descoberta"
      >
    >,
  curadoriaDisponivel = false,
): Produto {
  return {
    id: row.id,
    nome: row.nome,
    slug: row.slug,
    preco_antigo: Number(row.preco_antigo),
    preco_novo: Number(row.preco_atual),
    imagem_url: row.url_imagem,
    categoria: row.categoria,
    ordem: row.ordem ?? 0,
    descricao: row.descricao ?? "",
    imagens: Array.isArray(row.imagens) ? row.imagens.filter(Boolean) : [],
    sku: row.sku ?? null,
    fornecedor: null, // Supplier stays in the admin; not sent by the storefront API.
    medidas: row.medidas ?? null,
    cores: Array.isArray(row.cores) ? row.cores.filter(Boolean) : null,
    status_estoque: normalizeStockStatus(row.status_estoque),
    vitrine_black_friday: row.vitrine_black_friday ?? null,
    compre_junto_ids: Array.isArray(row.compre_junto_ids)
      ? [
          ...new Set(row.compre_junto_ids.filter((id) => typeof id === "string" && id !== row.id)),
        ].slice(0, 3)
      : [],
    parcelas_sem_juros: Number(row.parcelas_sem_juros ?? 0),
    variacoes_preco: publicPriceVariations(row.variacoes_preco),
    created_at: row.created_at,
    vitrine_semana_ordem: row.vitrine_semana_ordem ?? null,
    vitrine_novidade: (row.vitrine_novidade ?? "automatico") as Produto["vitrine_novidade"],
    vitrine_sala: (row.vitrine_sala ?? "automatico") as Produto["vitrine_sala"],
    vitrine_descoberta: row.vitrine_descoberta ?? true,
    curadoriaDisponivel,
  };
}

function mapHomepageCandidate(row: HomepageCandidateRow, curadoriaDisponivel: boolean): Produto {
  return {
    id: row.id,
    nome: row.nome,
    slug: row.slug,
    preco_antigo: Number(row.preco_antigo),
    preco_novo: Number(row.preco_atual),
    imagem_url: row.url_imagem,
    categoria: row.categoria,
    ordem: row.ordem ?? 0,
    descricao: row.descricao ?? "",
    imagens: [],
    sku: row.sku ?? null,
    fornecedor: null,
    medidas: row.medidas ?? null,
    cores: Array.isArray(row.cores) ? row.cores.filter(Boolean) : null,
    status_estoque: normalizeStockStatus(row.status_estoque),
    vitrine_black_friday: row.vitrine_black_friday ?? null,
    compre_junto_ids: [],
    parcelas_sem_juros: 0,
    variacoes_preco: [],
    created_at: row.created_at,
    vitrine_semana_ordem: row.vitrine_semana_ordem ?? null,
    vitrine_novidade: (row.vitrine_novidade ?? "automatico") as Produto["vitrine_novidade"],
    vitrine_sala: (row.vitrine_sala ?? "automatico") as Produto["vitrine_sala"],
    vitrine_descoberta: row.vitrine_descoberta ?? true,
    curadoriaDisponivel,
  };
}

const PUBLIC_CATALOG_CACHE_TTL_MS = 60_000;
const UNAVAILABLE_DESCRIPTION_PATTERN =
  /indispon[ií]vel|esgotad[oa]|sem estoque|n[aã]o temos dispon[ií]vel/i;

let publicCatalogCache: { data: Produto[]; expiresAt: number } | null = null;
let publicCatalogInFlight: Promise<Produto[]> | null = null;

export interface SearchCatalogSuggestionItem {
  id: string;
  nome: string;
  slug: string;
  imagem_url: string;
  categoria: string;
  preco_novo: number;
}

export function invalidatePublicCatalogCache() {
  publicCatalogCache = null;
  publicCatalogInFlight = null;
}

function getFreshCachedPublicProducts(): Produto[] | null {
  if (process.env.MOBI_LOCAL_HOME === "1") return null;
  if (publicCatalogCache && Date.now() < publicCatalogCache.expiresAt) {
    return publicCatalogCache.data;
  }
  return null;
}

async function getCachedPublicProducts(): Promise<Produto[]> {
  if (process.env.MOBI_LOCAL_HOME === "1") {
    return readPublicProducts();
  }
  const fresh = getFreshCachedPublicProducts();
  if (fresh) return fresh;
  if (!publicCatalogInFlight) {
    publicCatalogInFlight = readPublicProducts()
      .then((data) => {
        publicCatalogCache = { data, expiresAt: Date.now() + PUBLIC_CATALOG_CACHE_TTL_MS };
        return data;
      })
      .finally(() => {
        publicCatalogInFlight = null;
      });
  }
  return publicCatalogInFlight;
}

function toCatalogListProduto(
  product: Produto,
  options?: { keepDescription?: boolean },
): Produto {
  let medidas = product.medidas;
  let descricao = product.descricao;

  if (!options?.keepDescription) {
    if (
      !cleanCatalogMeasurementText(product.medidas) &&
      productMeasurements(product.medidas).length === 0
    ) {
      const extractedDim = getCatalogDimensionLabel(product);
      if (extractedDim) {
        medidas = extractedDim;
      }
    }
    descricao = UNAVAILABLE_DESCRIPTION_PATTERN.test(product.descricao) ? "indisponível" : "";
  }

  return {
    ...product,
    descricao,
    medidas,
    imagens: product.imagens.slice(0, 2),
    compre_junto_ids: [],
  };
}

async function readPublicHomepageProducts(): Promise<HomepageProducts> {
  const { readLocalHomeConfiguration } = await import("./home-local-store.server");
  const { readPublishedHomePage } = await import("./home-publication.server");
  const {
    applyHomeCuration,
    blackFridayProductIdsToLoad,
    homeProductSelections,
    publishedHomeProductSelections,
  } = await import("./home-configuration");

  const [allProducts, local, publishedHomePage] = await Promise.all([
    getCachedPublicProducts(),
    readLocalHomeConfiguration(),
    readPublishedHomePage(),
  ]);

  const candidates = allProducts.filter((product) => product.status_estoque !== "esgotado");
  const roomImages = selectHomepageRoomImages(candidates);
  const now = new Date();
  const selections = publishedHomePage
    ? publishedHomeProductSelections(candidates, publishedHomePage, now)
    : homeProductSelections(candidates, local?.config, now);
  const blackFridayIds = local?.config.sections.some(
    (section) => section.id === "blackFriday" && section.enabled,
  )
    ? blackFridayProductIdsToLoad(local.config, now)
    : [];
  const selectedIds = new Set([
    ...rehydrateHomepageSections(selections, []).productIds,
    ...blackFridayIds,
  ]);
  const currentProducts = allProducts.filter((product) => selectedIds.has(product.id));
  const detailedProducts = publishedHomePage
    ? currentProducts
    : applyHomeCuration(currentProducts, local?.config.curation);
  const hydrated = rehydrateHomepageSections(selections, detailedProducts);

  return {
    products: hydrated.products,
    roomImages,
    sectionIds: hydrated.sectionIds,
    configuration: local?.config ?? null,
    revisionId: local?.revisionId ?? null,
    publishedHomePage,
  };
}

async function readPublicRows(
  withCuration: boolean,
  withBundles = true,
): Promise<BasicPublicProductRow[]> {
  const supabase = createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
  );
  const batchSize = 1000;
  const selectColumns = withCuration
    ? withBundles
      ? PRODUCT_SELECT
      : PRODUCT_SELECT_CURATION
    : withBundles
      ? PRODUCT_SELECT_WITH_BUNDLES
      : PRODUCT_SELECT_BASE;
  const fetchRange = async (offset: number) => {
    const { data, error } = await supabase
      .from("produtos")
      .select(selectColumns)
      .gt("preco_atacado", 0)
      .gt("preco_atual", 0)
      .neq("url_imagem", "")
      .order("ordem", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + batchSize - 1);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    const rows = ((data ?? []) as unknown as BasicPublicProductRow[]).filter((row) =>
      row.url_imagem?.trim(),
    );
    return { rows, rawLength: data?.length ?? 0 };
  };

  const [first, second] = await Promise.all([fetchRange(0), fetchRange(batchSize)]);
  const products = [...first.rows, ...second.rows];
  if (second.rawLength < batchSize) return products;

  for (let offset = batchSize * 2; ; offset += batchSize) {
    const next = await fetchRange(offset);
    products.push(...next.rows);
    if (next.rawLength < batchSize) break;
  }
  return products;
}

async function readPublicProducts(): Promise<Produto[]> {
  const result = await readWithOptionalProductColumns(({ withCuration, withBundles }) =>
    readPublicRows(withCuration, withBundles),
  );
  return result.value.map((row) => mapProduto(row, result.withCuration));
}
export const getProdutos = createServerFn({ method: "GET" }).handler(getCachedPublicProducts);
export const getHomepageProducts = createServerFn({ method: "GET" }).handler(
  readPublicHomepageProducts,
);
export const getProduto = createServerFn({ method: "GET" })
  .inputValidator((input: { id: string }) => {
    if (typeof input?.id !== "string" || !input.id) throw new Error("id inválido");
    return { id: input.id };
  })
  .handler(async ({ data }): Promise<Produto | null> => {
    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.id);
    const cached = getFreshCachedPublicProducts();
    if (cached) {
      return (
        cached.find((item) => (isUUID ? item.id === data.id : item.slug === data.id)) ?? null
      );
    }

    const supabase = createClient<Database>(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_PUBLISHABLE_KEY!,
      { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
    );

    const readRow = async (withBundles: boolean) => {
      const query = supabase
        .from("produtos")
        .select(withBundles ? PRODUCT_SELECT_WITH_BUNDLES : PRODUCT_SELECT_BASE)
        .gt("preco_atacado", 0)
        .gt("preco_atual", 0)
        .neq("url_imagem", "");

      if (isUUID) query.eq("id", data.id);
      else query.eq("slug", data.id);
      const { data: row, error } = await query.maybeSingle();
      if (error) throw error;
      return row as unknown as BasicPublicProductRow | null;
    };

    const { value: row } = await readWithOptionalProductColumns(
      ({ withBundles }) => readRow(withBundles),
      { withCuration: false, withBundles: true },
    );
    if (!row) return null;

    return mapProduto(row);
  });

export const produtosQueryOptions = () =>
  queryOptions({
    queryKey: ["produtos"],
    queryFn: () => getProdutos(),
    staleTime: 60_000,
  });

export const homepageProductsQueryOptions = () =>
  queryOptions({
    queryKey: ["produtos", "homepage"],
    queryFn: () => getHomepageProducts(),
    staleTime: 60_000,
  });

export const produtoQueryOptions = (id: string) =>
  queryOptions({
    queryKey: ["produtos", id],
    queryFn: () => getProduto({ data: { id } }),
    staleTime: 60_000,
  });

export const getProdutosByCategoria = createServerFn({ method: "GET" })
  .inputValidator((input: { slug: string }) => {
    if (typeof input?.slug !== "string" || !input.slug) throw new Error("slug inválido");
    return { slug: input.slug };
  })
  .handler(async ({ data }): Promise<Produto[]> => {
    const cat = getCategory(data.slug);
    if (!cat) return [];

    return (await getCachedPublicProducts())
      .filter((product) => categoryMatches(product.categoria, cat.slug))
      .map((product) => toCatalogListProduto(product));
  });

export const categoriaProdutosQueryOptions = (slug: string) =>
  queryOptions({
    queryKey: ["produtos", "categoria", slug],
    queryFn: () => getProdutosByCategoria({ data: { slug } }),
    staleTime: 60_000,
  });

export const getCatalogProdutos = createServerFn({ method: "GET" })
  .inputValidator((input?: { q?: string; ofertas?: boolean }) => ({
    q: typeof input?.q === "string" ? input.q.trim() : "",
    ofertas: Boolean(input?.ofertas),
  }))
  .handler(async ({ data }): Promise<Produto[]> => {
    let items = await getCachedPublicProducts();
    if (data.ofertas) {
      items = items.filter((product) =>
        hasRealReferencePrice(product.preco_antigo, productDisplayPrice(product)),
      );
    }
    if (data.q) {
      return items
        .filter((product) => matchesCatalogSearch(product, data.q))
        .map((product) => toCatalogListProduto(product, { keepDescription: true }));
    }
    return items.map((product) => toCatalogListProduto(product));
  });

export const catalogProdutosQueryOptions = (filters?: { q?: string; ofertas?: boolean }) => {
  const q = filters?.q?.trim() ?? "";
  const ofertas = Boolean(filters?.ofertas);
  return queryOptions({
    queryKey: ["produtos", "catalog", q, ofertas],
    queryFn: () => getCatalogProdutos({ data: { q, ofertas } }),
    staleTime: 60_000,
  });
};

export const searchCatalogSuggestions = createServerFn({ method: "GET" })
  .inputValidator((input: { q: string }) => ({
    q: typeof input?.q === "string" ? input.q.trim() : "",
  }))
  .handler(async ({ data }): Promise<SearchCatalogSuggestionItem[]> => {
    if (data.q.length < 2) return [];
    const products = await getCachedPublicProducts();
    return products
      .filter((product) => matchesCatalogSearch(product, data.q))
      .sort((left, right) => catalogSearchScore(right, data.q) - catalogSearchScore(left, data.q))
      .slice(0, 4)
      .map((product) => ({
        id: product.id,
        nome: product.nome,
        slug: product.slug,
        imagem_url: product.imagem_url,
        categoria: product.categoria,
        preco_novo: product.preco_novo,
      }));
  });

export const getProdutosByIds = createServerFn({ method: "GET" })
  .inputValidator((input: { ids: string[] }) => ({
    ids: Array.isArray(input?.ids)
      ? [
          ...new Set(
            input.ids.filter((id): id is string => typeof id === "string" && Boolean(id.trim())),
          ),
        ].slice(0, 10)
      : [],
  }))
  .handler(async ({ data }): Promise<Produto[]> => {
    if (!data.ids.length) return [];
    const idSet = new Set(data.ids);
    const cached = getFreshCachedPublicProducts();
    // Reuse a full catalog read only when one is already available or in progress.
    const existing = cached ?? (publicCatalogInFlight ? await publicCatalogInFlight : null);
    if (existing) {
      return existing
        .filter((product) => idSet.has(product.id))
        .map((product) => toCatalogListProduto(product));
    }

    // An isolated lookup must not download the entire catalog on a cold instance.
    // Invalid IDs previously matched nothing; avoid sending them to the UUID filter.
    const ids = data.ids.filter((id) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id),
    );
    if (!ids.length) return [];
    const supabase = createClient<Database>(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_PUBLISHABLE_KEY!,
      { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
    );
    const result = await readWithOptionalProductColumns(async ({ withCuration, withBundles }) => {
      const columns = withCuration
        ? withBundles ? PRODUCT_SELECT : PRODUCT_SELECT_CURATION
        : withBundles ? PRODUCT_SELECT_WITH_BUNDLES : PRODUCT_SELECT_BASE;
      const { data: rows, error } = await supabase
        .from("produtos")
        .select(columns)
        .in("id", ids)
        .gt("preco_atacado", 0)
        .gt("preco_atual", 0)
        .neq("url_imagem", "")
        .order("ordem", { ascending: true })
        .order("id", { ascending: true });
      if (error) throw Object.assign(new Error(error.message), { code: error.code });
      return ((rows ?? []) as unknown as BasicPublicProductRow[]).filter(
        (row) => row.url_imagem?.trim(),
      );
    });
    return result.value.map((row) => toCatalogListProduto(mapProduto(row, result.withCuration)));
  });

export const getRelatedProdutos = createServerFn({ method: "GET" })
  .inputValidator((input: { id: string; categoria: string; preco: number }) => {
    const id = typeof input?.id === "string" ? input.id.trim() : "";
    const categoria = typeof input?.categoria === "string" ? input.categoria.trim() : "";
    const preco = Number(input?.preco);
    if (!id || !categoria || !Number.isFinite(preco) || preco <= 0) {
      throw new Error("Parâmetros inválidos para produtos relacionados");
    }
    return { id, categoria, preco };
  })
  .handler(async ({ data }): Promise<Produto[]> => {
    const sortRelated = (items: Produto[]) =>
      [...items].sort((a, b) => {
        const diffA = Math.abs(a.preco_novo - data.preco);
        const diffB = Math.abs(b.preco_novo - data.preco);
        if (diffA !== diffB) return diffA - diffB;
        const orderDiff = (a.ordem ?? 0) - (b.ordem ?? 0);
        if (orderDiff !== 0) return orderDiff;
        return a.id.localeCompare(b.id, "pt-BR");
      });

    const cached = getFreshCachedPublicProducts();
    if (cached) {
      const eligible = cached.filter(
        (item) =>
          item.id !== data.id &&
          item.status_estoque !== "esgotado" &&
          Boolean(item.imagem_url?.trim()),
      );
      const exactMatches = sortRelated(
        eligible.filter((item) => item.categoria === data.categoria),
      ).slice(0, 4);
      if (exactMatches.length >= 4) return exactMatches;

      const parentRoom = CATEGORIES.find((room) => categoryMatches(data.categoria, room.slug));
      if (!parentRoom) return exactMatches;

      const seenIds = new Set(exactMatches.map((item) => item.id));
      const roomMatches = sortRelated(
        eligible.filter(
          (item) => !seenIds.has(item.id) && categoryMatches(item.categoria, parentRoom.slug),
        ),
      );
      return [...exactMatches, ...roomMatches].slice(0, 4);
    }

    const supabase = createClient<Database>(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_PUBLISHABLE_KEY!,
      { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
    );

    const { data: exactRows, error } = await supabase
      .from("produtos")
      .select(PRODUCT_SELECT_BASE)
      .eq("categoria", data.categoria)
      .neq("id", data.id)
      .neq("status_estoque", "esgotado")
      .gt("preco_atacado", 0)
      .gt("preco_atual", 0)
      .neq("url_imagem", "")
      .order("ordem", { ascending: true })
      .limit(24);
    if (error) throw new Error(error.message);

    const exactMatches = sortRelated(
      ((exactRows ?? []) as unknown as BasicPublicProductRow[])
        .filter((row) => Boolean(row.url_imagem?.trim()))
        .map((row) => mapProduto(row)),
    ).slice(0, 4);

    if (exactMatches.length >= 4) return exactMatches;

    const parentRoom = CATEGORIES.find((room) => categoryMatches(data.categoria, room.slug));
    if (!parentRoom) return exactMatches;

    const { data: fallbackRows, error: fallbackError } = await supabase
      .from("produtos")
      .select(PRODUCT_SELECT_BASE)
      .neq("id", data.id)
      .neq("status_estoque", "esgotado")
      .gt("preco_atacado", 0)
      .gt("preco_atual", 0)
      .neq("url_imagem", "")
      .order("ordem", { ascending: true })
      .limit(80);
    if (fallbackError) throw new Error(fallbackError.message);

    const seenIds = new Set(exactMatches.map((item) => item.id));
    const roomMatches = sortRelated(
      ((fallbackRows ?? []) as unknown as BasicPublicProductRow[])
        .filter(
          (row) =>
            Boolean(row.url_imagem?.trim()) &&
            !seenIds.has(row.id) &&
            categoryMatches(row.categoria, parentRoom.slug),
        )
        .map((row) => mapProduto(row)),
    );

    return [...exactMatches, ...roomMatches].slice(0, 4);
  });

export const relatedProdutosQueryOptions = (id: string, categoria: string, preco: number) =>
  queryOptions({
    queryKey: ["produtos", "related", id, categoria, preco],
    queryFn: () => getRelatedProdutos({ data: { id, categoria, preco } }),
    staleTime: 60_000,
  });
