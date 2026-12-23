import { createServerFn } from "@tanstack/react-start";
import { createHash, timingSafeEqual } from "node:crypto";
import type { Database, Json } from "@/integrations/supabase/types";
import {
  DEFAULT_HOMEPAGE_BANNERS,
  type HomepageBanner,
  type HomepageBannerInput,
} from "@/lib/homepage-banners";
import { hasRealReferencePrice } from "@/lib/price-reference";
import { ADMIN_REVIEW_QUERY_LIMIT } from "@/lib/admin-overview";
import {
  isEligibleBundleProduct,
  normalizeProductBundleIds,
  prepareProductBundleWrite,
} from "./product-bundles.ts";
import { invalidatePublicCatalogCache } from "./products.functions";
import { invalidateHomepageBannersCache } from "./homepage-banners.functions";
import { galleryArrayFilter, planGalleryRow, validateGalleryRows } from "./admin-gallery-batch";
import {
  classifySupplierPageResponse,
  isAllowedSupplierCheckUrl,
  isGlideHostname,
  type ProductStockStatus,
  type SupplierUrlCheckResult,
} from "./stock-monitor.ts";
import {
  fetchAlpoimPublicCatalog,
  matchesCanonicalSupplier,
  planSupplierStockSync,
} from "./stock-sync-engine.ts";

export interface ProdutoInput {
  id: string;
  nome: string;
  slug?: string;
  preco_antigo?: number | null;
  preco_novo: number;
  imagem_url: string;
  imagens?: string[];
  variacoes_preco?: PriceVariation[];
  categoria?: string;
  ordem?: number;
  fornecedor?: string;
  referencia?: string;
  preco_fornecedor?: number | null;
  link_fornecedor?: string;
  fonte_preco?: string;
  vendas_ultimos_30_dias?: number;
  descricao?: string;
  medidas?: string;
  cores?: string[];
  status_estoque?: "nao_verificado" | "disponivel" | "esgotado" | "revisar";
  compre_junto_ids?: string[];
  vitrine_black_friday?: boolean | null;
  deduplicateExisting?: boolean;
}

function checkPassword(input: string) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) throw new Error("ADMIN_PASSWORD não configurado.");
  const a = createHash("sha256")
    .update(String(input ?? ""), "utf8")
    .digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error("Senha administrativa incorreta.");
  }
}

export const readAdminStudioWorkspace = createServerFn({ method: "POST" })
  .validator((input: { password: string }) => ({ password: String(input?.password ?? "") }))
  .handler(async ({ data }) => {
    checkPassword(data.password);
    const { remoteStudioStore } = await import("./admin-studio-store.server");
    return JSON.stringify(await remoteStudioStore().read());
  });

export const getAdminStudioStorageMode = createServerFn({ method: "POST" })
  .validator((input: { password: string }) => ({ password: String(input?.password ?? "") }))
  .handler(async ({ data }) => {
    checkPassword(data.password);
    return {
      remote: process.env.MOBI_REMOTE_STUDIO === "1",
      homePublicationEnabled: process.env.MOBI_REMOTE_HOME === "1",
    };
  });

export const changeAdminStudioWorkspace = createServerFn({ method: "POST" })
  .validator((input: { password: string; command: unknown }) => ({
    password: String(input?.password ?? ""),
    command: input?.command,
  }))
  .handler(async ({ data }) => {
    checkPassword(data.password);
    const { normalizeStudioWorkspaceCommand } = await import("./admin-studio-transport");
    const command = normalizeStudioWorkspaceCommand(data.command);
    const { remoteStudioStore } = await import("./admin-studio-store.server");
    const products = await listAdminProdutos({ data: { password: data.password } });
    let sourceValues;
    if (command.action === "recover") {
      const { currentStudioSources } = await import("./admin-studio-sources.server");
      const bannerSource = await listAdminHomepageBanners({ data: { password: data.password } });
      sourceValues = currentStudioSources(products, bannerSource.banners);
    }
    const transport = remoteStudioStore({
      sourceValues,
      products,
      homePublicationEnabled: process.env.MOBI_REMOTE_HOME === "1",
    });
    const current = await transport.read();
    const { applyStudioWorkspaceCommand } = await import("./admin-studio-transport");
    const next = applyStudioWorkspaceCommand(current, command, {
      date: new Date().toISOString(),
      sourceValues,
      products,
      homePublicationEnabled: process.env.MOBI_REMOTE_HOME === "1",
    });
    const scope =
      command.action === "publishHomePage"
        ? "pages"
        : command.action === "restore"
          ? current.workspace.history.find((revision) => revision.id === command.revisionId)?.scope
          : command.action !== "recover"
            ? command.scope
            : undefined;
    const { validateStudioResource } = await import("./studio-validation");
    const scopes = command.action === "recover" ? command.scopes : scope ? [scope] : [];
    if (!scopes.length) throw new Error("Área de revisão inválida.");
    const resources = { ...next.workspace.entries };
    if (command.action === "publishHomePage") delete resources.products;
    const errors = scopes.flatMap((key) =>
      validateStudioResource(key, next.workspace.entries[key], products, resources),
    );
    if (errors.length) throw new Error(errors.join(" "));
    const result = JSON.stringify(await transport.change(command));
    invalidatePublicCatalogCache();
    invalidateHomepageBannersCache();
    return result;
  });

export type ProdutoAdmin = Database["public"]["Tables"]["produtos"]["Row"];
export type ProdutoScrapImport = Database["public"]["Tables"]["scraped_products"]["Row"];

export interface ProdutoScrapImportInput {
  supplier: string;
  name: string;
  category?: string | null;
  price?: number | null;
  price_variations?: Array<{
    name: string;
    sku: string;
    supplier_price: number;
  }>;
  currency?: string | null;
  sku?: string | null;
  references?: string | null;
  colors?: string | null;
  availability?: string[];
  measurements?: string | null;
  description?: string | null;
  image_urls?: string[];
  product_url?: string | null;
  scraped_at?: string | null;
}

export interface PriceVariation {
  name: string;
  sku: string;
  supplier_price: number | null;
  sale_price: number | null;
}

export type HomeCurationMode = "automatico" | "incluir" | "ocultar";

export interface HomeProductCurationInput {
  id: string;
  novidade: HomeCurationMode;
  sala: HomeCurationMode;
  descoberta: boolean;
}

const ADMIN_PRODUCTS_PAGE_SIZE = 500;

export const listAdminProdutos = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string }) => ({ password: String(input?.password ?? "") }))
  .handler(async ({ data }): Promise<ProdutoAdmin[]> => {
    checkPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const {
      data: firstPage,
      error: firstPageError,
      count,
    } = await supabaseAdmin
      .from("produtos")
      .select("*", { count: "exact" })
      .order("ordem", { ascending: true })
      .order("id", { ascending: true })
      .range(0, ADMIN_PRODUCTS_PAGE_SIZE - 1);

    if (firstPageError) throw new Error(firstPageError.message);
    if (count == null) throw new Error("Não foi possível confirmar o total de produtos.");

    const rows: ProdutoAdmin[] = firstPage ?? [];
    while (rows.length < count) {
      const from = rows.length;
      const { data: nextPage, error: nextPageError } = await supabaseAdmin
        .from("produtos")
        .select("*")
        .order("ordem", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + ADMIN_PRODUCTS_PAGE_SIZE - 1);

      if (nextPageError) throw new Error(nextPageError.message);
      if (!nextPage?.length) {
        throw new Error(`O catálogo retornou ${rows.length} de ${count} produtos.`);
      }
      rows.push(...nextPage);
    }

    if (rows.length !== count) {
      throw new Error(`O catálogo retornou ${rows.length} de ${count} produtos.`);
    }

    return rows;
  });

export const homepageCurationStatus = createServerFn({ method: "POST" })
  .validator((input: { password: string }) => ({
    password: String(input?.password ?? ""),
  }))
  .handler(async ({ data }) => {
    checkPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("produtos").select("vitrine_semana_ordem").limit(0);
    if (!error) return { available: true as const };
    if (
      error.code === "42703" ||
      error.code === "PGRST204" ||
      /vitrine_semana_ordem/i.test(error.message)
    ) {
      return { available: false as const };
    }
    throw new Error(error.message);
  });

export const saveHomepageCuration = createServerFn({ method: "POST" })
  .validator(
    (input: { password: string; weeklyIds: string[]; settings: HomeProductCurationInput[] }) => {
      const weeklyIds = Array.isArray(input?.weeklyIds) ? input.weeklyIds.map(String) : [];
      const settings = Array.isArray(input?.settings)
        ? input.settings.map((item) => ({
            id: String(item?.id ?? ""),
            novidade: item?.novidade,
            sala: item?.sala,
            descoberta: item?.descoberta,
          }))
        : [];
      const allowed = new Set<HomeCurationMode>(["automatico", "incluir", "ocultar"]);
      if (weeklyIds.length > 4 || weeklyIds.some((id) => !id || id.length > 160)) {
        throw new Error("Escolha até quatro produtos válidos para a semana.");
      }
      if (settings.length > 5000) {
        throw new Error("Atualize a lista do catálogo antes de salvar a vitrine.");
      }
      if (
        settings.some(
          (item) =>
            !item.id ||
            item.id.length > 160 ||
            !allowed.has(item.novidade as HomeCurationMode) ||
            !allowed.has(item.sala as HomeCurationMode) ||
            typeof item.descoberta !== "boolean",
        )
      ) {
        throw new Error("Revise as opções de exibição dos produtos.");
      }
      if (
        new Set(weeklyIds).size !== weeklyIds.length ||
        new Set(settings.map((item) => item.id)).size !== settings.length
      ) {
        throw new Error("Há produtos repetidos na seleção da vitrine.");
      }
      return {
        password: String(input?.password ?? ""),
        weeklyIds,
        settings: settings as HomeProductCurationInput[],
      };
    },
  )
  .handler(async ({ data }) => {
    checkPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    if (data.weeklyIds.length) {
      const { data: selectedProducts, error: productsError } = await supabaseAdmin
        .from("produtos")
        .select("id, preco_atual, preco_atacado, url_imagem, descricao, cores")
        .in("id", data.weeklyIds);
      if (productsError) throw new Error(productsError.message);
      if (selectedProducts?.length !== data.weeklyIds.length) {
        throw new Error("Atualize o catálogo: um produto escolhido não está mais disponível.");
      }
      const unavailable = /indispon[ií]vel|esgotad[oa]|sem estoque|n[aã]o temos dispon[ií]vel/i;
      const invalid = selectedProducts.some(
        (product) =>
          Number(product.preco_atual ?? 0) <= 0 ||
          Number(product.preco_atacado ?? 0) <= 0 ||
          !/^https?:\/\//i.test(product.url_imagem ?? "") ||
          unavailable.test(String(product.descricao ?? "") + " " + (product.cores ?? []).join(" ")),
      );
      if (invalid) throw new Error("Escolha somente produtos publicados e disponíveis.");
    }

    const { error } = await supabaseAdmin.rpc("save_homepage_curation", {
      p_weekly_ids: data.weeklyIds,
      p_home_settings: data.settings as unknown as Json,
    });
    if (error) throw new Error(error.message);
    invalidatePublicCatalogCache();
    return { ok: true as const };
  });

function isMissingHomepageBannersTable(error: { code?: string; message: string }) {
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    (error.message.toLowerCase().includes("homepage_banners") &&
      /schema cache|does not exist|could not find|relation/i.test(error.message))
  );
}

export const listAdminHomepageBanners = createServerFn({ method: "POST" })
  .validator((input: { password: string }) => ({
    password: String(input?.password ?? ""),
  }))
  .handler(async ({ data }): Promise<{ available: boolean; banners: HomepageBanner[] }> => {
    checkPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin
      .from("homepage_banners")
      .select("*")
      .order("position", { ascending: true });

    if (error) {
      if (isMissingHomepageBannersTable(error)) {
        return { available: false, banners: DEFAULT_HOMEPAGE_BANNERS };
      }
      throw new Error(error.message);
    }

    const byPosition = new Map((rows ?? []).map((banner) => [banner.position, banner]));
    return {
      available: true,
      banners: DEFAULT_HOMEPAGE_BANNERS.map(
        (fallback) => byPosition.get(fallback.position) ?? fallback,
      ),
    };
  });

export const saveHomepageBanners = createServerFn({ method: "POST" })
  .validator((input: { password: string; banners: HomepageBannerInput[] }) => {
    const source = Array.isArray(input?.banners) ? input.banners : [];
    if (source.length !== 3) throw new Error("Mantenha os três espaços de banner do carrossel.");
    const banners = source.map((banner, index) => ({
      position: index + 1,
      image_url: String(banner?.image_url ?? "").trim(),
      eyebrow: String(banner?.eyebrow ?? "").trim(),
      title: String(banner?.title ?? "").trim(),
      subtitle: String(banner?.subtitle ?? "").trim(),
      cta_label: String(banner?.cta_label ?? "").trim(),
      cta_href: String(banner?.cta_href ?? "").trim(),
      active: banner?.active === true,
    }));

    if (
      banners.some(
        (banner) =>
          !/^https:\/\//i.test(banner.image_url) ||
          !banner.title ||
          banner.title.length > 120 ||
          banner.eyebrow.length > 60 ||
          banner.subtitle.length > 220 ||
          banner.cta_label.length > 50 ||
          banner.cta_href.length > 300 ||
          !(
            (banner.cta_href.startsWith("/") && !banner.cta_href.startsWith("//")) ||
            /^https:\/\//i.test(banner.cta_href)
          ),
      )
    ) {
      throw new Error("Confira as imagens, os títulos e os links dos banners.");
    }
    if (!banners.some((banner) => banner.active)) {
      throw new Error("Deixe pelo menos um banner ativo.");
    }

    return { password: String(input?.password ?? ""), banners };
  })
  .handler(async ({ data }) => {
    checkPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("homepage_banners").upsert(
      data.banners.map((banner) => ({ ...banner, updated_at: new Date().toISOString() })),
      { onConflict: "position" },
    );
    if (error) throw new Error(error.message);
    invalidateHomepageBannersCache();
    return { ok: true as const };
  });

export const listPendingScrapedProducts = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string }) => ({ password: String(input?.password ?? "") }))
  .handler(async ({ data }): Promise<ProdutoScrapImport[]> => {
    checkPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin
      .from("scraped_products")
      .select("*")
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(ADMIN_REVIEW_QUERY_LIMIT);
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const importScrapedProducts = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string; records: ProdutoScrapImportInput[] }) => ({
    password: String(input?.password ?? ""),
    records: Array.isArray(input?.records) ? input.records : [],
  }))
  .handler(async ({ data }) => {
    checkPassword(data.password);
    if (!data.records.length) throw new Error("O arquivo não contém produtos para importar.");
    if (data.records.length > 500) throw new Error("Importe no máximo 500 produtos por arquivo.");

    const rows: Database["public"]["Tables"]["scraped_products"]["Insert"][] = data.records.map(
      (record) => {
        const name = String(record.name ?? "").trim();
        const supplier = String(record.supplier ?? "").trim();
        if (!name || !supplier) throw new Error("Todos os produtos precisam de nome e fornecedor.");
        const price = record.price == null ? null : Number(record.price);
        if (price != null && (!Number.isFinite(price) || price < 0)) {
          throw new Error(`Preço de fornecedor inválido em ${name}.`);
        }
        const imageUrls = Array.isArray(record.image_urls)
          ? record.image_urls
              .map((value) => String(value).trim())
              .filter((value) => /^https?:\/\//i.test(value))
          : [];
        return {
          supplier: supplier.slice(0, 120),
          name: name.slice(0, 200),
          category: String(record.category ?? "").trim() || null,
          supplier_price: price,
          price_variations: Array.isArray(record.price_variations)
            ? record.price_variations
                .map((variation) => ({
                  name: String(variation.name ?? "").trim(),
                  sku: String(variation.sku ?? "").trim(),
                  supplier_price: Number(variation.supplier_price),
                  sale_price: null,
                }))
                .filter(
                  (variation) =>
                    variation.name &&
                    variation.sku &&
                    Number.isFinite(variation.supplier_price) &&
                    variation.supplier_price >= 0,
                )
            : [],
          currency: record.currency === "BRL" ? "BRL" : null,
          sku: String(record.sku ?? "").trim() || null,
          reference: String(record.references ?? "").trim() || null,
          colors: String(record.colors ?? "").trim() || null,
          availability: Array.isArray(record.availability) ? record.availability.map(String) : [],
          measurements: String(record.measurements ?? "").trim() || null,
          description: String(record.description ?? "").trim() || null,
          image_urls: imageUrls,
          source_url: String(record.product_url ?? "").trim() || null,
          scraped_at: record.scraped_at ?? null,
        };
      },
    );

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: inserted, error } = await supabaseAdmin
      .from("scraped_products")
      .upsert(rows, { onConflict: "supplier,name" })
      .select("id");
    if (error) throw new Error(error.message);
    return { received: rows.length, processed: inserted?.length ?? 0 };
  });

export const completeScrapedProductImport = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string; importId: string; productId: string }) => ({
    password: String(input?.password ?? ""),
    importId: String(input?.importId ?? ""),
    productId: String(input?.productId ?? ""),
  }))
  .handler(async ({ data }) => {
    checkPassword(data.password);
    if (!data.importId || !data.productId) throw new Error("Importação inválida.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("scraped_products")
      .update({ status: "imported", product_id: data.productId })
      .eq("id", data.importId);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 80);
}

function normalize(input: ProdutoInput) {
  const nome = String(input.nome ?? "").trim();
  if (!nome) throw new Error("Nome é obrigatório.");
  const imagem = String(input.imagem_url ?? "").trim();
  if (!/^https?:\/\//i.test(imagem)) throw new Error("Imagem deve ser uma URL http(s).");
  const precoNovo = Number(input.preco_novo);
  if (!isFinite(precoNovo) || precoNovo < 0) throw new Error("Preço novo inválido.");
  const precoFornecedor = input.preco_fornecedor == null ? null : Number(input.preco_fornecedor);
  if (precoFornecedor != null && (!isFinite(precoFornecedor) || precoFornecedor < 0)) {
    throw new Error("Preço do fornecedor inválido.");
  }
  const variacoesPreco: PriceVariation[] = Array.isArray(input.variacoes_preco)
    ? input.variacoes_preco.map((variation) => {
        const supplierPrice =
          variation.supplier_price == null ? null : Number(variation.supplier_price);
        const salePrice = variation.sale_price == null ? null : Number(variation.sale_price);
        if (
          !variation.name.trim() ||
          !variation.sku.trim() ||
          (supplierPrice != null && (!Number.isFinite(supplierPrice) || supplierPrice < 0)) ||
          (salePrice != null && (!Number.isFinite(salePrice) || salePrice < 0))
        ) {
          throw new Error("Revise nome e preços de cada opção do produto.");
        }
        return {
          name: variation.name.trim(),
          sku: variation.sku.trim(),
          supplier_price: supplierPrice,
          sale_price: salePrice,
        };
      })
    : [];
  if (
    input.vitrine_black_friday !== undefined &&
    input.vitrine_black_friday !== null &&
    typeof input.vitrine_black_friday !== "boolean"
  ) {
    throw new Error("Participação Black Friday inválida.");
  }
  const precoAntigoInput =
    input.preco_antigo == null || input.preco_antigo === 0 ? null : Number(input.preco_antigo);
  if (precoAntigoInput != null && (!Number.isFinite(precoAntigoInput) || precoAntigoInput < 0)) {
    throw new Error("Preço anterior inválido.");
  }

  const idRaw = String(input.id ?? "").trim();
  const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idRaw);
  const id = isUUID ? idRaw : undefined;

  const slug = String(input.slug ?? "").trim() || slugify(nome);
  if (!slug) throw new Error("Slug inválido.");

  const categoria = String(input.categoria ?? "Geral").trim();
  const linkFornecedor = String(input.link_fornecedor ?? "").trim();
  if (linkFornecedor && !/^https?:\/\//i.test(linkFornecedor)) {
    throw new Error("Link do fornecedor deve ser uma URL http(s).");
  }

  return {
    id,
    nome: nome.slice(0, 200),
    slug,
    preco_antigo: precoAntigoInput,
    vitrine_black_friday: input.vitrine_black_friday,
    preco_novo: precoNovo,
    imagem_url: imagem.slice(0, 500),
    imagens: Array.isArray(input.imagens)
      ? input.imagens
          .map((value) => String(value).trim())
          .filter((value) => /^https?:\/\//i.test(value))
      : [],
    variacoes_preco: variacoesPreco,
    ordem: Number.isFinite(Number(input.ordem)) ? Number(input.ordem) : 0,
    categoria,
    fornecedor:
      String(input.fornecedor ?? "")
        .trim()
        .slice(0, 120) || null,
    referencia:
      String(input.referencia ?? "")
        .trim()
        .slice(0, 120) || null,
    preco_fornecedor: precoFornecedor,
    link_fornecedor: linkFornecedor.slice(0, 1000) || null,
    fonte_preco:
      String(input.fonte_preco ?? linkFornecedor)
        .trim()
        .slice(0, 1000) || null,
    vendas_ultimos_30_dias: Math.max(0, Number(input.vendas_ultimos_30_dias ?? 0) || 0),
    descricao: String(input.descricao ?? "").trim(),
    medidas: String(input.medidas ?? "").trim() || null,
    cores: Array.isArray(input.cores)
      ? input.cores
          .map(String)
          .map((cor) => cor.trim())
          .filter(Boolean)
      : [],
    status_estoque:
      input.status_estoque === "disponivel" ||
      input.status_estoque === "esgotado" ||
      input.status_estoque === "revisar" ||
      input.status_estoque === "nao_verificado"
        ? input.status_estoque
        : undefined,
    compre_junto_ids:
      input.compre_junto_ids === undefined
        ? undefined
        : normalizeProductBundleIds(input.compre_junto_ids, { selfId: idRaw, requireUuid: true }),
  };
}

export const checkAdminPassword = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string }) => ({ password: String(input?.password ?? "") }))
  .handler(async ({ data }) => {
    checkPassword(data.password);
    return { ok: true as const };
  });

export const upsertProduto = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string; produto: ProdutoInput }) => ({
    password: String(input?.password ?? ""),
    produto: input.produto,
  }))
  .handler(async ({ data }) => {
    checkPassword(data.password);
    const row = normalize(data.produto);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let existing: ProdutoAdmin | null = null;
    if (data.produto.deduplicateExisting) {
      if (row.id) {
        const result = await supabaseAdmin
          .from("produtos")
          .select("*")
          .eq("id", row.id)
          .limit(1)
          .maybeSingle();
        if (result.error) throw new Error(result.error.message);
        existing = result.data;
      }
      if (!existing && row.fornecedor && row.referencia) {
        const result = await supabaseAdmin
          .from("produtos")
          .select("*")
          .eq("fornecedor", row.fornecedor)
          .eq("sku", row.referencia)
          .limit(1)
          .maybeSingle();
        if (result.error) throw new Error(result.error.message);
        existing = result.data;
      }
      if (!existing && row.referencia) {
        const result = await supabaseAdmin
          .from("produtos")
          .select("*")
          .eq("sku", row.referencia)
          .limit(1)
          .maybeSingle();
        if (result.error) throw new Error(result.error.message);
        if (
          result.data &&
          (!result.data.fornecedor || !row.fornecedor || result.data.fornecedor === row.fornecedor)
        ) {
          existing = result.data;
        }
      }
      if (!existing) {
        const result = await supabaseAdmin
          .from("produtos")
          .select("*")
          .eq("slug", row.slug)
          .limit(1)
          .maybeSingle();
        if (result.error) throw new Error(result.error.message);
        if (
          result.data &&
          (!result.data.fornecedor || !row.fornecedor || result.data.fornecedor === row.fornecedor)
        ) {
          existing = result.data;
        }
      }
    }

    const existingImages = existing?.imagens ?? [];
    const images = [...new Set([...existingImages, ...row.imagens])];
    const existingVariations = Array.isArray(existing?.variacoes_preco)
      ? (existing.variacoes_preco as unknown as PriceVariation[])
      : [];
    const oldVariationBySku = new Map(
      existingVariations.map((variation) => [variation.sku, variation]),
    );
    const mergedVariations = new Map(oldVariationBySku);
    for (const variation of row.variacoes_preco) {
      const oldVariation = oldVariationBySku.get(variation.sku);
      mergedVariations.set(variation.sku, {
        ...oldVariation,
        ...variation,
        sale_price: variation.sale_price ?? oldVariation?.sale_price ?? null,
      });
    }
    const variations = [...mergedVariations.values()];

    const precoAtual =
      existing?.preco_atual && existing.preco_atual > 0 ? existing.preco_atual : row.preco_novo;
    const precoAntigoExistente = Number(existing?.preco_antigo ?? 0);
    const manterPrecoAntigoExistente =
      data.produto.deduplicateExisting &&
      existing != null &&
      hasRealReferencePrice(precoAntigoExistente, Number(existing.preco_atual));
    const precoAntigo =
      row.preco_antigo != null && row.preco_antigo > precoAtual
        ? row.preco_antigo
        : manterPrecoAntigoExistente
          ? precoAntigoExistente
          : precoAtual;

    const bundleInput = row.compre_junto_ids ?? existing?.compre_junto_ids;
    const bundleIds =
      bundleInput === undefined
        ? undefined
        : normalizeProductBundleIds(bundleInput, {
            selfId: existing?.id ?? row.id,
            requireUuid: true,
          });
    const bundleWrite = await prepareProductBundleWrite(bundleIds, async () => {
      const { error: schemaError } = await supabaseAdmin
        .from("produtos")
        .select("compre_junto_ids")
        .limit(0);
      return schemaError;
    });
    if (bundleIds?.length) {
      const { data: relatedProducts, error: relatedProductsError } = await supabaseAdmin
        .from("produtos")
        .select("id, preco_atual, preco_atacado, url_imagem, descricao, cores")
        .in("id", bundleIds);
      if (relatedProductsError) throw new Error(relatedProductsError.message);
      const eligibleIds = new Set(
        (relatedProducts ?? []).filter(isEligibleBundleProduct).map((product) => product.id),
      );
      if (bundleIds.some((id) => !eligibleIds.has(id))) {
        throw new Error(
          "Revise o Compre junto: cada complemento precisa ter preço, custo e foto HTTPS válidos, sem indicação de indisponibilidade.",
        );
      }
    }

    const dbRow: Database["public"]["Tables"]["produtos"]["Insert"] = {
      nome: existing?.nome ?? row.nome,
      slug: existing?.slug ?? row.slug,
      preco_antigo: precoAntigo,
      preco_atual: precoAtual,
      url_imagem: existing?.url_imagem || row.imagem_url,
      imagens: images,
      variacoes_preco: variations.map(({ name, sku, supplier_price, sale_price }) => ({
        name,
        sku,
        supplier_price,
        sale_price,
      })),
      categoria: existing?.categoria ?? row.categoria,
      ordem: existing?.ordem ?? row.ordem,
      fornecedor: existing?.fornecedor ?? row.fornecedor,
      sku: existing?.sku ?? row.referencia,
      preco_atacado: row.preco_fornecedor ?? existing?.preco_atacado ?? null,
      url_fornecedor: existing?.url_fornecedor ?? row.link_fornecedor,
      fonte_preco: existing?.fonte_preco ?? row.fonte_preco,
      vendas_ultimos_30_dias: existing?.vendas_ultimos_30_dias ?? row.vendas_ultimos_30_dias,
      descricao: existing?.descricao || row.descricao,
      medidas: existing?.medidas || row.medidas,
      cores: existing?.cores?.length ? existing.cores : row.cores,
      status_estoque: row.status_estoque ?? existing?.status_estoque ?? "nao_verificado",
      ...(row.status_estoque
        ? {
            estoque_atualizado_em: new Date().toISOString(),
            estoque_fonte: "Painel Mobi",
          }
        : {}),
      ...(row.vitrine_black_friday !== undefined
        ? { vitrine_black_friday: row.vitrine_black_friday }
        : {}),
      ...bundleWrite,
    };

    if (existing?.id || row.id) {
      dbRow.id = existing?.id ?? row.id!;
    }

    const { data: inserted, error } = await supabaseAdmin
      .from("produtos")
      .upsert(dbRow, { onConflict: "id" })
      .select("id")
      .single();

    if (error) throw new Error(error.message);
    if (!inserted) throw new Error("Erro ao salvar produto no banco.");
    invalidatePublicCatalogCache();
    return { ok: true as const, id: inserted.id, duplicate: Boolean(existing) };
  });

const batchGalleryColumns = "id,sku,slug,nome,url_imagem,imagens" as const;

export const adminGalleryBatch = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string; rows: unknown; confirm?: string }) => ({
    password: String(input?.password ?? ""),
    rows: input?.rows,
    confirm: String(input?.confirm ?? ""),
  }))
  .handler(async ({ data }) => {
    checkPassword(data.password);
    const rows = validateGalleryRows(data.rows);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const result = await supabaseAdmin
      .from("produtos")
      .select(batchGalleryColumns)
      .in(
        "id",
        rows.map((row) => row.id),
      );
    if (result.error) throw new Error(result.error.message);
    const byId = new Map(result.data.map((row) => [row.id, row]));
    const plans = rows.map((row) => ({ row, plan: planGalleryRow(row, byId.get(row.id)) }));
    const checksum = createHash("sha256").update(JSON.stringify(plans)).digest("hex");
    if (data.confirm && data.confirm !== checksum) {
      throw new Error("A galeria mudou. Revise uma nova prévia antes de publicar.");
    }
    const results = [];
    let changed = false;
    for (const { row, plan } of plans) {
      const item = {
        id: row.id,
        sku: row.sku,
        slug: row.slug,
        nome: plan.current?.nome ?? "",
        cover: plan.current?.url_imagem ?? null,
        added: plan.added,
        before: plan.before,
        after: plan.after,
        status: plan.status as string,
      };
      if (data.confirm && plan.status === "ready" && plan.current) {
        const old = plan.current;
        const update = supabaseAdmin
          .from("produtos")
          .update({ imagens: [...(old.imagens ?? []), ...plan.added] })
          .eq("id", row.id)
          .eq("sku", row.sku)
          .eq("slug", row.slug)
          .eq("nome", old.nome)
          .eq("url_imagem", old.url_imagem!);
        const compare =
          old.imagens === null
            ? update.is("imagens", null)
            : update.filter("imagens", "eq", galleryArrayFilter(old.imagens));
        try {
          const { data: applied, error } = await compare.select("id").maybeSingle();
          item.status = error ? "error" : applied ? "published" : "conflict";
          if (applied && !error) changed = true;
        } catch {
          item.status = "unconfirmed";
        }
      }
      results.push(item);
    }
    if (data.confirm) invalidatePublicCatalogCache();
    return { checksum, results, changed };
  });

export const quickUpdateProductPrice = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string; id: string; preco_atual: number }) => {
    const id = String(input?.id ?? "").trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new Error("ID de produto inválido.");
    }
    const rawPrice = Number(input?.preco_atual);
    if (!Number.isFinite(rawPrice) || rawPrice < 0) {
      throw new Error("Preço de venda inválido.");
    }
    return {
      password: String(input?.password ?? ""),
      id,
      preco_atual: Math.round(rawPrice * 100) / 100,
    };
  })
  .handler(async ({ data }) => {
    checkPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: existing, error: fetchError } = await supabaseAdmin
      .from("produtos")
      .select("id, preco_atual, preco_antigo, preco_atacado, variacoes_preco")
      .eq("id", data.id)
      .maybeSingle();

    if (fetchError) throw new Error(fetchError.message);
    if (!existing) throw new Error("Produto não encontrado.");

    const existingVariations = Array.isArray(existing.variacoes_preco)
      ? (existing.variacoes_preco as unknown as PriceVariation[])
      : [];
    if (existingVariations.length > 1) {
      throw new Error(
        "Este produto possui múltiplas variações de preço; abra os detalhes para precificar cada opção.",
      );
    }

    const nextPrecoAtual = data.preco_atual;
    const existingOldPrice = Number(existing.preco_antigo ?? 0);
    const nextPrecoAntigo = hasRealReferencePrice(existingOldPrice, nextPrecoAtual)
      ? existingOldPrice
      : nextPrecoAtual;

    const patch: Database["public"]["Tables"]["produtos"]["Update"] = {
      preco_atual: nextPrecoAtual,
      preco_antigo: nextPrecoAntigo,
    };
    let nextVariations = existingVariations;
    if (existingVariations.length === 1) {
      nextVariations = [
        {
          ...existingVariations[0],
          sale_price: nextPrecoAtual > 0 ? nextPrecoAtual : null,
        },
      ];
      patch.variacoes_preco = nextVariations.map(({ name, sku, supplier_price, sale_price }) => ({
        name,
        sku,
        supplier_price,
        sale_price,
      }));
    }

    const { error: updateError } = await supabaseAdmin
      .from("produtos")
      .update(patch)
      .eq("id", data.id);

    if (updateError) throw new Error(updateError.message);
    invalidatePublicCatalogCache();
    return {
      ok: true as const,
      id: data.id,
      preco_atual: nextPrecoAtual,
      preco_antigo: nextPrecoAntigo,
      variacoes_preco: nextVariations,
    };
  });

const ALLOWED_STOCK_STATUSES = new Set([
  "nao_verificado",
  "disponivel",
  "esgotado",
  "revisar",
] as const);

function classifyScrapedAvailability(value: unknown): "disponivel" | "esgotado" | null {
  const entries = Array.isArray(value) ? value.map(String) : [];
  if (entries.length === 0) return null;
  if (
    entries.some((entry) => /\bdispon[ií]vel\b/i.test(entry) && !/indispon[ií]vel/i.test(entry))
  ) {
    return "disponivel";
  }
  if (entries.some((entry) => /indispon[ií]vel|esgotad/i.test(entry))) {
    return "esgotado";
  }
  return null;
}

export const bulkUpdateProductStock = createServerFn({ method: "POST" })
  .inputValidator(
    (input: {
      password: string;
      status: "nao_verificado" | "disponivel" | "esgotado" | "revisar";
      supplier?: string;
      ids?: string[];
      onlyUnverified?: boolean;
    }) => {
      const status = String(input?.status ?? "").trim() as
        "nao_verificado" | "disponivel" | "esgotado" | "revisar";
      if (!ALLOWED_STOCK_STATUSES.has(status)) throw new Error("Status de estoque inválido.");
      const supplier = input?.supplier?.trim() || undefined;
      const ids = Array.isArray(input?.ids)
        ? input.ids.map((id) => String(id).trim()).filter(Boolean)
        : undefined;
      if (!supplier && !ids?.length) {
        throw new Error("Informe um fornecedor ou lista de produtos para atualizar.");
      }
      return {
        password: String(input?.password ?? ""),
        status,
        supplier,
        ids,
        onlyUnverified: Boolean(input?.onlyUnverified),
      };
    },
  )
  .handler(async ({ data }) => {
    checkPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const now = new Date().toISOString();
    let query = supabaseAdmin
      .from("produtos")
      .update({
        status_estoque: data.status,
        estoque_atualizado_em: now,
        estoque_fonte: "Painel Mobi",
      })
      .gt("preco_atacado", 0)
      .gt("preco_atual", 0)
      .neq("url_imagem", "");
    if (data.supplier) query = query.eq("fornecedor", data.supplier);
    if (data.ids?.length) query = query.in("id", data.ids);
    if (data.onlyUnverified) query = query.eq("status_estoque", "nao_verificado");
    const { data: updated, error } = await query.select("id");
    if (error) throw new Error(error.message);
    invalidatePublicCatalogCache();
    return { updated: updated?.length ?? 0 };
  });

export const syncScrapedStockToProducts = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string }) => ({ password: String(input?.password ?? "") }))
  .handler(async ({ data }) => {
    checkPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: scrapedRows, error } = await supabaseAdmin
      .from("scraped_products")
      .select("product_id, availability")
      .not("product_id", "is", null);
    if (error) throw new Error(error.message);

    const availIds: string[] = [];
    const outIds: string[] = [];
    for (const row of scrapedRows ?? []) {
      const pid = row.product_id?.trim();
      if (!pid) continue;
      const classified = classifyScrapedAvailability(row.availability);
      if (classified === "disponivel") availIds.push(pid);
      else if (classified === "esgotado") outIds.push(pid);
    }

    const now = new Date().toISOString();
    const updateBatch = async (ids: string[], status: "disponivel" | "esgotado") => {
      let total = 0;
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        const { data: rows, error: updateError } = await supabaseAdmin
          .from("produtos")
          .update({
            status_estoque: status,
            estoque_atualizado_em: now,
            estoque_fonte: "Raspagem vinculada",
          })
          .in("id", chunk)
          .select("id");
        if (updateError) throw new Error(updateError.message);
        total += rows?.length ?? 0;
      }
      return total;
    };

    const disponivelCount = availIds.length
      ? await updateBatch([...new Set(availIds)], "disponivel")
      : 0;
    const outOnlyIds = [...new Set(outIds)].filter((id) => !availIds.includes(id));
    const esgotadoCount = outOnlyIds.length ? await updateBatch(outOnlyIds, "esgotado") : 0;
    invalidatePublicCatalogCache();
    return { disponivelCount, esgotadoCount };
  });

const MAX_SUPPLIER_URL_CHECKS_PER_BATCH = 20;
const SUPPLIER_URL_CHECK_CONCURRENCY = 4;
const SUPPLIER_URL_CHECK_TIMEOUT_MS = 7000;
const SUPPLIER_URL_MAX_BODY_BYTES = 256 * 1024;

async function readBoundedResponseText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, 250_000);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalBytes = 0;
  let text = "";
  try {
    while (totalBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk =
        value.byteLength + totalBytes > maxBytes ? value.subarray(0, maxBytes - totalBytes) : value;
      totalBytes += chunk.byteLength;
      text += decoder.decode(chunk, { stream: true });
      if (totalBytes >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    text += decoder.decode();
    return text;
  } finally {
    reader.releaseLock();
  }
}

async function checkSingleSupplierUrl(item: {
  id: string;
  url: string;
}): Promise<SupplierUrlCheckResult> {
  if (!isAllowedSupplierCheckUrl(item.url)) {
    return {
      id: item.id,
      url: item.url,
      outcome: "inconclusive",
      confidence: "low",
      reason: "URL inválida ou bloqueada para verificação automática.",
      httpStatus: null,
    };
  }
  if (isGlideHostname(item.url)) {
    return {
      id: item.id,
      url: item.url,
      ...classifySupplierPageResponse({ url: item.url, httpStatus: null }),
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SUPPLIER_URL_CHECK_TIMEOUT_MS);
  try {
    const response = await fetch(item.url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; MobiStockMonitor/1.0)",
        accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        "accept-language": "pt-BR,pt;q=0.9",
      },
    });
    const finalUrl = response.url || item.url;
    if (finalUrl && !isAllowedSupplierCheckUrl(finalUrl)) {
      await response.body?.cancel().catch(() => {});
      return {
        id: item.id,
        url: item.url,
        outcome: "inconclusive",
        confidence: "low",
        reason: "Redirecionamento para endereço não permitido.",
        httpStatus: response.status,
      };
    }
    const html = await readBoundedResponseText(response, SUPPLIER_URL_MAX_BODY_BYTES);
    return {
      id: item.id,
      url: item.url,
      ...classifySupplierPageResponse({
        url: item.url,
        finalUrl,
        httpStatus: response.status,
        html,
      }),
    };
  } catch (err) {
    const errorMessage =
      err instanceof Error
        ? err.name === "AbortError"
          ? "Tempo esgotado (7s)"
          : err.message
        : "Erro desconhecido";
    return {
      id: item.id,
      url: item.url,
      ...classifySupplierPageResponse({
        url: item.url,
        httpStatus: null,
        errorMessage,
      }),
    };
  } finally {
    clearTimeout(timer);
  }
}

export const checkSupplierProductUrls = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string; items: Array<{ id: string; url: string }> }) => {
    const rawItems = Array.isArray(input?.items) ? input.items : [];
    const seen = new Set<string>();
    const items: Array<{ id: string; url: string }> = [];
    for (const entry of rawItems) {
      const id = String(entry?.id ?? "").trim();
      const url = String(entry?.url ?? "").trim();
      if (!id || !url || seen.has(id)) continue;
      seen.add(id);
      items.push({ id, url });
      if (items.length >= MAX_SUPPLIER_URL_CHECKS_PER_BATCH) break;
    }
    return {
      password: String(input?.password ?? ""),
      items,
    };
  })
  .handler(async ({ data }): Promise<{ results: SupplierUrlCheckResult[] }> => {
    checkPassword(data.password);
    if (!data.items.length) return { results: [] };

    const results: SupplierUrlCheckResult[] = new Array(data.items.length);
    let cursor = 0;
    const workerCount = Math.min(SUPPLIER_URL_CHECK_CONCURRENCY, data.items.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < data.items.length) {
        const index = cursor++;
        results[index] = await checkSingleSupplierUrl(data.items[index]);
      }
    });
    await Promise.all(workers);
    return { results };
  });

export const applyProductStockChanges = createServerFn({ method: "POST" })
  .inputValidator(
    (input: {
      password: string;
      updates: Array<{ id: string; status: ProductStockStatus }>;
      source?: string;
    }) => {
      const rawUpdates = Array.isArray(input?.updates) ? input.updates : [];
      const deduped = new Map<string, ProductStockStatus>();
      for (const entry of rawUpdates) {
        const id = String(entry?.id ?? "").trim();
        const status = String(entry?.status ?? "").trim() as ProductStockStatus;
        if (!id) continue;
        if (!ALLOWED_STOCK_STATUSES.has(status)) {
          throw new Error(`Status de estoque inválido: ${status || "vazio"}.`);
        }
        deduped.set(id, status);
      }
      if (!deduped.size) {
        throw new Error("Informe ao menos um produto para atualizar o estoque.");
      }
      const source =
        String(input?.source ?? "")
          .trim()
          .slice(0, 80) || "Painel Mobi";
      return {
        password: String(input?.password ?? ""),
        updates: [...deduped.entries()].map(([id, status]) => ({ id, status })),
        source,
      };
    },
  )
  .handler(async ({ data }): Promise<{ updated: number }> => {
    checkPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const byStatus = new Map<ProductStockStatus, string[]>();
    for (const entry of data.updates) {
      const bucket = byStatus.get(entry.status) ?? [];
      bucket.push(entry.id);
      byStatus.set(entry.status, bucket);
    }

    const now = new Date().toISOString();
    let totalUpdated = 0;
    for (const [status, ids] of byStatus.entries()) {
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        const { data: rows, error } = await supabaseAdmin
          .from("produtos")
          .update({
            status_estoque: status,
            estoque_atualizado_em: now,
            estoque_fonte: data.source,
          })
          .in("id", chunk)
          .select("id");
        if (error) throw new Error(error.message);
        totalUpdated += rows?.length ?? 0;
      }
    }

    invalidatePublicCatalogCache();
    return { updated: totalUpdated };
  });

export interface StockSyncWorkflowLatestRun {
  id: number;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface StockSyncWorkflowStatus {
  canDispatch: boolean;
  workflowUrl: string;
  secretsUrl: string;
  latestRun: StockSyncWorkflowLatestRun | null;
}

export interface AlpoimSyncNowResult {
  crawledCount: number;
  pagesFetched: number;
  storeCount: number;
  matchedCount: number;
  matchRate: number;
  aborted: boolean;
  abortReason: string | null;
  appliedCount: number;
  counts: {
    toDisponivel: number;
    toEsgotado: number;
    toRevisar: number;
    unchanged: number;
  };
  sampleUpdates: Array<{
    id: string;
    nome: string;
    currentStatus: ProductStockStatus;
    nextStatus: ProductStockStatus;
    reason: string;
  }>;
}

const VALID_SYNC_SUPPLIERS = new Set(["all", "alpoim", "tropical", "sr-moveis"]);

function stockSyncRepoConfig() {
  const repo = (process.env.GITHUB_STOCK_SYNC_REPO || "rafapeck10-max/loja").trim();
  const token = (process.env.GITHUB_STOCK_SYNC_TOKEN || "").trim();
  return {
    repo,
    token,
    workflowUrl: `https://github.com/${repo}/actions/workflows/stock-sync.yml`,
    secretsUrl: `https://github.com/${repo}/settings/secrets/actions`,
  };
}

export const syncAlpoimCatalogNow = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string; dryRun?: boolean }) => ({
    password: String(input?.password ?? ""),
    dryRun: Boolean(input?.dryRun),
  }))
  .handler(async ({ data }): Promise<AlpoimSyncNowResult> => {
    checkPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const batchSize = 500;
    const rows = [];
    for (let offset = 0; ; offset += batchSize) {
      const { data: batch, error } = await supabaseAdmin
        .from("produtos")
        .select(
          "id, nome, slug, sku, fornecedor, url_fornecedor, fonte_preco, url_imagem, status_estoque, estoque_atualizado_em",
        )
        .order("id", { ascending: true })
        .range(offset, offset + batchSize - 1);
      if (error) throw new Error(error.message);
      const list = batch ?? [];
      rows.push(...list);
      if (list.length < batchSize) break;
    }

    const alpoimProducts = rows.filter((row) => matchesCanonicalSupplier(row.fornecedor, "alpoim"));

    const { items: remoteItems, pagesFetched } = await fetchAlpoimPublicCatalog({
      maxPages: 25,
      perPage: 100,
      timeoutMs: 10_000,
    });

    const plan = planSupplierStockSync({
      supplier: "Alpoim Distribuidora",
      storeProducts: alpoimProducts,
      remoteItems,
    });

    let appliedCount = 0;
    if (!data.dryRun && !plan.aborted && plan.updates.length > 0) {
      const byStatus = new Map<ProductStockStatus, string[]>();
      for (const update of plan.updates) {
        const bucket = byStatus.get(update.nextStatus) ?? [];
        bucket.push(update.id);
        byStatus.set(update.nextStatus, bucket);
      }
      const now = new Date().toISOString();
      for (const [status, ids] of byStatus.entries()) {
        for (let i = 0; i < ids.length; i += 200) {
          const chunk = ids.slice(i, i + 200);
          const { data: updatedRows, error: updateError } = await supabaseAdmin
            .from("produtos")
            .update({
              status_estoque: status,
              estoque_atualizado_em: now,
              estoque_fonte: "Robô Alpoim",
            })
            .in("id", chunk)
            .select("id");
          if (updateError) throw new Error(updateError.message);
          appliedCount += updatedRows?.length ?? 0;
        }
      }
      invalidatePublicCatalogCache();
    }

    return {
      crawledCount: remoteItems.length,
      pagesFetched,
      storeCount: plan.storeCount,
      matchedCount: plan.matchedCount,
      matchRate: plan.matchRate,
      aborted: plan.aborted,
      abortReason: plan.abortReason,
      appliedCount,
      counts: plan.counts,
      sampleUpdates: plan.updates.slice(0, 15),
    };
  });

export const getStockSyncWorkflowStatus = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string }) => ({
    password: String(input?.password ?? ""),
  }))
  .handler(async ({ data }): Promise<StockSyncWorkflowStatus> => {
    checkPassword(data.password);
    const { repo, token, workflowUrl, secretsUrl } = stockSyncRepoConfig();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const headers: Record<string, string> = {
        accept: "application/vnd.github+json",
        "user-agent": "MobiAdminStockSync/1.0",
      };
      if (token) headers.authorization = `Bearer ${token}`;

      const res = await fetch(
        `https://api.github.com/repos/${repo}/actions/workflows/stock-sync.yml/runs?per_page=3`,
        { headers, signal: controller.signal },
      );
      if (!res.ok) {
        return { canDispatch: Boolean(token), workflowUrl, secretsUrl, latestRun: null };
      }
      const payload = (await res.json()) as {
        workflow_runs?: Array<{
          id: number;
          status: string;
          conclusion: string | null;
          html_url: string;
          created_at: string;
          updated_at: string;
        }>;
      };
      const first = payload.workflow_runs?.[0];
      return {
        canDispatch: Boolean(token),
        workflowUrl,
        secretsUrl,
        latestRun: first
          ? {
              id: first.id,
              status: first.status,
              conclusion: first.conclusion,
              htmlUrl: first.html_url,
              createdAt: first.created_at,
              updatedAt: first.updated_at,
            }
          : null,
      };
    } catch {
      return { canDispatch: Boolean(token), workflowUrl, secretsUrl, latestRun: null };
    } finally {
      clearTimeout(timer);
    }
  });

export const triggerStockSyncWorkflow = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string; supplier?: string; dryRun?: boolean }) => {
    const supplier = String(input?.supplier ?? "all")
      .trim()
      .toLowerCase();
    if (!VALID_SYNC_SUPPLIERS.has(supplier)) {
      throw new Error("Fornecedor inválido para disparar o robô.");
    }
    return {
      password: String(input?.password ?? ""),
      supplier,
      dryRun: Boolean(input?.dryRun),
    };
  })
  .handler(
    async ({ data }): Promise<{ triggered: boolean; needsToken: boolean; workflowUrl: string }> => {
      checkPassword(data.password);
      const { repo, token, workflowUrl } = stockSyncRepoConfig();
      if (!token) {
        return { triggered: false, needsToken: true, workflowUrl };
      }

      const res = await fetch(
        `https://api.github.com/repos/${repo}/actions/workflows/stock-sync.yml/dispatches`,
        {
          method: "POST",
          headers: {
            accept: "application/vnd.github+json",
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            "user-agent": "MobiAdminStockSync/1.0",
          },
          body: JSON.stringify({
            ref: "main",
            inputs: {
              supplier: data.supplier,
              dry_run: String(data.dryRun),
            },
          }),
        },
      );

      if (!res.ok) {
        const text = (await res.text().catch(() => "")).slice(0, 200);
        throw new Error(
          `Não foi possível disparar o robô no GitHub (HTTP ${res.status})${text ? `: ${text}` : "."}`,
        );
      }
      return { triggered: true, needsToken: false, workflowUrl };
    },
  );

export const deleteProduto = createServerFn({ method: "POST" })
  .inputValidator((input: { password: string; id: string }) => ({
    password: String(input?.password ?? ""),
    id: String(input?.id ?? ""),
  }))
  .handler(async ({ data }) => {
    checkPassword(data.password);
    if (!data.id) throw new Error("ID obrigatório.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("produtos").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    invalidatePublicCatalogCache();
    return { ok: true as const };
  });
