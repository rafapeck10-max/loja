import { categoryMatches } from "./constants.ts";

export interface CartCrossSellCandidate {
  id: string;
  slug: string;
  nome: string;
  categoria: string;
  imagem_url: string;
  preco_novo: number;
  status_estoque?: string | null;
  variacoes_preco?: Array<{
    sku?: string | null;
    name?: string | null;
    sale_price?: number | null;
  }> | null;
}

const COMPLEMENT_RULES: ReadonlyArray<{
  sources: readonly string[];
  targets: readonly string[];
}> = [
  {
    sources: ["sofas", "poltronas"],
    targets: ["paineis", "racks-bancadas", "mesas-laterais", "poltronas", "aparadores"],
  },
  {
    sources: [
      "colchoes-e-bases",
      "colchoes",
      "cama-box",
      "camas-casal",
      "camas-solteiro",
      "camas-com-bau",
    ],
    targets: ["cabeceiras", "mesas-de-cabeceira", "travesseiros-enxoval", "comodas"],
  },
  {
    sources: ["salas-de-jantar", "mesas-de-jantar", "conjuntos-mesa-cadeiras"],
    targets: ["aparadores", "cristaleiras", "cadeiras", "banquetas"],
  },
  {
    sources: ["cozinha", "cozinhas-completas", "cozinhas-compactas", "kits-cozinha"],
    targets: ["balcoes-aereos", "fruteiras", "banquetas", "mesas-de-jantar"],
  },
  {
    sources: ["roupeiros", "dormitorios"],
    targets: ["comodas", "mesas-de-cabeceira", "penteadeiras", "cabeceiras"],
  },
];

function hasMultiplePricedVariations(product: CartCrossSellCandidate): boolean {
  const priced = (product.variacoes_preco ?? []).filter(
    (item) => item.sku && item.name && item.sale_price != null && item.sale_price > 0,
  );
  return priced.length > 1;
}

function isEligibleComplement(
  product: CartCrossSellCandidate,
  cartIds: ReadonlySet<string>,
): boolean {
  return (
    !cartIds.has(product.id) &&
    product.status_estoque !== "esgotado" &&
    product.preco_novo > 0 &&
    /^https?:\/\//i.test(product.imagem_url) &&
    !hasMultiplePricedVariations(product)
  );
}

/** Pick up to `limit` unambiguous complementary products not already in the cart. */
export function pickCartComplements<T extends CartCrossSellCandidate>(
  cartItems: readonly { id: string; category?: string | null }[],
  catalogProducts: readonly T[],
  limit = 2,
): T[] {
  if (!cartItems.length || !catalogProducts.length || limit <= 0) return [];
  const cartIds = new Set(cartItems.map((item) => item.id));
  const cartCategories = new Set(
    cartItems
      .map(
        (item) => item.category ?? catalogProducts.find((prod) => prod.id === item.id)?.categoria,
      )
      .filter((category): category is string => Boolean(category)),
  );

  const targetSlugs = new Set<string>();
  for (const cartCategory of cartCategories) {
    for (const rule of COMPLEMENT_RULES) {
      if (rule.sources.some((slug) => categoryMatches(cartCategory, slug))) {
        rule.targets.forEach((target) => targetSlugs.add(target));
      }
    }
  }

  const eligible = catalogProducts.filter((product) => isEligibleComplement(product, cartIds));
  const direct = targetSlugs.size
    ? eligible.filter((product) =>
        [...targetSlugs].some((slug) => categoryMatches(product.categoria, slug)),
      )
    : [];
  const directIds = new Set(direct.map((product) => product.id));
  const fallback = eligible.filter((product) => !directIds.has(product.id));

  return [...direct, ...fallback].slice(0, limit);
}
