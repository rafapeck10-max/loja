import {
  cleanCatalogMeasurementText,
  getCatalogColors,
  getCatalogMaterials,
} from "./catalog-search.ts";
import { CATEGORIES, categoryMatches } from "./constants.ts";
import { parseProductPublicCopy, publicDescription } from "./product-copy.ts";
import { normalizeHttpUrl, structuredSku } from "./seo.ts";
import { SITE_URL } from "./site-metadata.ts";

export interface MerchantFeedProduct {
  id: string;
  nome: string;
  slug: string;
  categoria: string;
  descricao: string;
  medidas: string | null;
  cores: string[] | null;
  url_imagem: string;
  imagens: string[];
  sku: string | null;
  preco_atacado: number | null;
  preco_atual: number;
  variacoes_preco: Array<{ sale_price?: number | null }> | unknown;
  status_estoque: string;
}

const FEED_HEADERS = [
  "id",
  "title",
  "description",
  "link",
  "image_link",
  "additional_image_link",
  "availability",
  "price",
  "condition",
  "identifier_exists",
  "brand",
  "mpn",
  "product_type",
  "color",
  "material",
  "google_product_category",
  "custom_label_0",
  "custom_label_1",
] as const;

const GOOGLE_PRODUCT_CATEGORY_RULES: ReadonlyArray<readonly [string, string]> = [
  ["sofas", "Furniture > Sofas"],
  ["poltronas", "Furniture > Chairs"],
  ["paineis", "Furniture > Entertainment Centers & TV Stands"],
  ["roupeiros", "Furniture > Cabinets & Storage > Armoires & Wardrobes"],
  ["comodas", "Furniture > Cabinets & Storage > Dressers"],
  ["penteadeiras", "Furniture > Cabinets & Storage > Vanities"],
  ["mesas-de-cabeceira", "Furniture > Tables > Nightstands"],
  ["livreiros-multiusos", "Furniture > Shelving"],
  ["travesseiros-enxoval", "Home & Garden > Linens & Bedding > Bedding > Pillows"],
  ["camas-casal", "Furniture > Beds & Accessories > Beds & Bed Frames"],
  ["camas-solteiro", "Furniture > Beds & Accessories > Beds & Bed Frames"],
  ["camas-com-bau", "Furniture > Beds & Accessories > Beds & Bed Frames"],
  ["beliches", "Furniture > Beds & Accessories > Beds & Bed Frames"],
  ["bicamas", "Furniture > Beds & Accessories > Beds & Bed Frames"],
  ["cama-box", "Furniture > Beds & Accessories > Beds & Bed Frames"],
  ["colchoes", "Furniture > Beds & Accessories"],
  ["bases", "Furniture > Beds & Accessories"],
  ["colchoes-caixas", "Furniture > Beds & Accessories"],
  ["cabeceiras", "Furniture > Beds & Accessories"],
  ["colchoes-e-bases", "Furniture > Beds & Accessories"],
  ["banquetas", "Furniture > Chairs > Table & Bar Stools"],
  ["cadeiras", "Furniture > Chairs"],
  ["mesas-de-jantar", "Furniture > Tables"],
  ["conjuntos-mesa-cadeiras", "Furniture > Tables"],
  ["mesas-laterais", "Furniture > Tables > Accent Tables"],
  ["cozinha", "Furniture > Cabinets & Storage"],
  ["aparadores", "Furniture > Cabinets & Storage"],
  ["cristaleiras", "Furniture > Cabinets & Storage"],
  ["modulados-quarto", "Furniture > Cabinets & Storage"],
  ["decoracao", "Home & Garden > Decor"],
];

export function googleProductCategoryFor(categoria: string): string {
  const matched = GOOGLE_PRODUCT_CATEGORY_RULES.find(([slug]) => categoryMatches(categoria, slug));
  return matched ? matched[1] : "Furniture";
}

function priceBandCustomLabel(price: number): string {
  if (price < 500) return "ate-500";
  if (price < 1000) return "500-1000";
  if (price < 2000) return "1000-2000";
  return "acima-2000";
}

function topLevelCategoryLabel(categoria: string): string {
  const matched = CATEGORIES.find(
    (cat) => cat.slug !== "sala-de-estar" && categoryMatches(categoria, cat.slug),
  );
  return matched ? matched.slug : "moveis";
}

function sanitizeTsvCell(value: string, maxLength?: number): string {
  const normalized = value
    .replace(/<[^>]*>/g, " ")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[\t\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!maxLength || normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).replace(/\s+\S*$/, "")}…`;
}

function buildFeedDescription(product: MerchantFeedProduct): string {
  const parsed = parseProductPublicCopy({
    nome: product.nome,
    descricao: product.descricao,
    medidas: product.medidas,
  });
  const cleanedMeasures = cleanCatalogMeasurementText(product.medidas);
  const extractedMeasures = parsed.extractedMeasurements
    .map((item) => `${item.label} ${item.value}`)
    .join("; ");
  const measuresSummary = cleanedMeasures || extractedMeasures;
  const copy = parsed.blocks.length
    ? parsed.blocks
        .map((block) => (block.kind === "list" ? block.items.join(", ") : block.text))
        .join(" ")
    : publicDescription(product.descricao);
  const parts = [product.nome, measuresSummary ? `Medidas: ${measuresSummary}` : "", copy].filter(
    Boolean,
  );
  return sanitizeTsvCell(parts.join(". "), 5000);
}

function effectiveVariationPrices(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) =>
      entry && typeof entry === "object" && !Array.isArray(entry)
        ? Number((entry as { sale_price?: unknown }).sale_price)
        : NaN,
    )
    .filter((price) => Number.isFinite(price) && price > 0);
}

export function buildMerchantFeedTsv(products: ReadonlyArray<MerchantFeedProduct>): string {
  const rows: string[] = [FEED_HEADERS.join("\t")];
  for (const product of products) {
    if (product.status_estoque !== "disponivel" && product.status_estoque !== "esgotado") continue;
    if (!(Number(product.preco_atacado) > 0)) continue;
    const variationPrices = effectiveVariationPrices(product.variacoes_preco);
    const effectivePrice =
      variationPrices.length > 0 ? Math.min(...variationPrices) : Number(product.preco_atual);
    if (!Number.isFinite(effectivePrice) || effectivePrice <= 0) continue;
    const primaryImage = normalizeHttpUrl(product.url_imagem, true) ?? "";
    if (!primaryImage || !product.slug?.trim()) continue;

    const additionalImages = [
      ...new Set(
        (Array.isArray(product.imagens) ? product.imagens : [])
          .map((src) => normalizeHttpUrl(String(src ?? ""), true))
          .filter(
            (src): src is string =>
              typeof src === "string" &&
              src !== primaryImage &&
              !src.includes(",") &&
              !src.includes("\t"),
          ),
      ),
    ].slice(0, 10);

    const sku = structuredSku(product.sku);
    const colors = getCatalogColors({
      nome: product.nome,
      categoria: product.categoria,
      cores: product.cores,
      descricao: product.descricao,
      medidas: product.medidas,
    });
    const materials = getCatalogMaterials({
      nome: product.nome,
      categoria: product.categoria,
      descricao: product.descricao,
    });

    rows.push(
      [
        sanitizeTsvCell(product.id, 50),
        sanitizeTsvCell(product.nome, 150),
        buildFeedDescription(product),
        `${SITE_URL}/produto/${encodeURIComponent(product.slug)}`,
        primaryImage,
        additionalImages.join(","),
        product.status_estoque === "disponivel" ? "in_stock" : "out_of_stock",
        `${effectivePrice.toFixed(2)} BRL`,
        "new",
        sku ? "yes" : "no",
        sku ? "Mobi" : "",
        sku ?? "",
        sanitizeTsvCell(product.categoria, 150),
        sanitizeTsvCell(colors.slice(0, 3).join("/"), 100),
        sanitizeTsvCell(materials.slice(0, 3).join("/"), 200),
        googleProductCategoryFor(product.categoria),
        priceBandCustomLabel(effectivePrice),
        topLevelCategoryLabel(product.categoria),
      ].join("\t"),
    );
  }
  return rows.join("\n");
}
