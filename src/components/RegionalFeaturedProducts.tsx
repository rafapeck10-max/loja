import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ProductCard } from "@/components/ProductCard";
import {
  homepageProductsQueryOptions,
  type HomepageProducts,
  type Produto,
} from "@/lib/products.functions";

const MAX_FEATURED = 8;

function selectFeaturedRegionalProducts(data: HomepageProducts | undefined): Produto[] {
  if (!data?.products?.length) return [];
  const byId = new Map(data.products.map((product) => [product.id, product]));
  const picked: Produto[] = [];
  const seen = new Set<string>();

  const pushIfAvailable = (product: Produto | undefined) => {
    if (!product || seen.has(product.id)) return;
    if (product.status_estoque === "esgotado") return;
    seen.add(product.id);
    picked.push(product);
  };

  for (const id of [
    ...(data.sectionIds?.weekly ?? []),
    ...(data.sectionIds?.discovery ?? []),
    ...(data.sectionIds?.new ?? []),
  ]) {
    pushIfAvailable(byId.get(id));
    if (picked.length >= MAX_FEATURED) return picked;
  }

  for (const product of data.products) {
    pushIfAvailable(product);
    if (picked.length >= MAX_FEATURED) break;
  }

  return picked;
}

export function RegionalFeaturedProducts({
  cityName,
  initialHomepage,
}: {
  cityName: string;
  initialHomepage?: HomepageProducts;
}) {
  const { data } = useQuery({
    ...homepageProductsQueryOptions(),
    ...(initialHomepage ? { initialData: initialHomepage } : {}),
    staleTime: 60_000,
  });

  const featured = selectFeaturedRegionalProducts(data);
  if (!featured.length) return null;

  return (
    <section className="mt-9" aria-labelledby="local-featured-products">
      <div className="mobi-section-title">
        <div>
          <h2 id="local-featured-products" className="text-2xl text-deep-green">
            Móveis disponíveis para entrega grátis em {cityName}
          </h2>
          <p className="text-sm text-text-light">
            Peça pelo site sem pagar nada agora e pague somente quando receber.
          </p>
        </div>
        <Link to="/" search={{ all: true, page: 1 }} hash="catalogo" className="mobi-text-link">
          Ver catálogo completo
        </Link>
      </div>
      <div className="mobi-grid mobi-home-product-grid mobi-regional-product-grid mt-4">
        {featured.map((produto) => (
          <ProductCard key={produto.id} produto={produto} />
        ))}
      </div>
    </section>
  );
}
