import { useLayoutEffect } from "react";
import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { categoriaProdutosQueryOptions } from "@/lib/products.functions";
import { StoreCatalog } from "@/components/StoreCatalog";

import { categoryMatches, getCategory } from "@/lib/constants";
import {
  breadcrumbs,
  categoryDescription,
  categoryUrl,
  collectionSeo,
  jsonLd,
  seoHead,
} from "@/lib/seo";
import { SITE_URL } from "@/lib/site-metadata";
import { CATALOG_BATCH_SIZE } from "@/lib/catalog-page-state";
import {
  catalogUrlSearch,
  parseCatalogUrlState,
  type CatalogSearchParams,
} from "@/lib/catalog-url-state";

export const Route = createFileRoute("/categoria/$slug")({
  validateSearch: (search: Record<string, unknown>): CatalogSearchParams => {
    const state = parseCatalogUrlState(search);
    return catalogUrlSearch(state, state.page);
  },
  loader: ({ context, params }) => {
    if (!getCategory(params.slug)) throw notFound();
    return context.queryClient.ensureQueryData(categoriaProdutosQueryOptions(params.slug));
  },
  pendingComponent: CategoriaLoadingState,
  head: ({ params, match, loaderData }) => {
    const cat = getCategory(params.slug);
    const {
      page,
      sort,
      minPrice,
      maxPrice,
      material,
      color,
      feature,
      dimension,
      widthMaxCm,
      heightMaxCm,
      depthClosedMaxCm,
      depthOpenMaxCm,
    } = parseCatalogUrlState(match.search);
    const title = `${cat?.label ?? "Categoria"} em Nova Iguaçu – Pagamento na Entrega${page > 1 ? ` – Página ${page}` : ""} | Mobi`;
    const url = categoryUrl(params.slug, page);
    const matchingProducts =
      loaderData?.filter((product) => categoryMatches(product.categoria, params.slug)) ?? [];
    const count = matchingProducts.length;
    const outOfRange = page > Math.max(1, Math.ceil(count / CATALOG_BATCH_SIZE));
    const rawDescription = categoryDescription(params.slug);
    const suffix = " Pagamento na entrega e frete grátis.";
    const description =
      rawDescription.length + suffix.length <= 160 ? `${rawDescription}${suffix}` : rawDescription;
    const head = seoHead(title, description, url);
    return {
      ...head,
      meta: [
        ...head.meta,
        ...(!cat ||
        count === 0 ||
        outOfRange ||
        sort !== "recommended" ||
        minPrice ||
        maxPrice ||
        material !== "all" ||
        color !== "all" ||
        feature !== "all" ||
        dimension ||
        widthMaxCm ||
        heightMaxCm ||
        depthClosedMaxCm ||
        depthOpenMaxCm
          ? [{ name: "robots", content: "noindex,follow" }]
          : []),
      ],
      scripts: [
        jsonLd(
          breadcrumbs([
            { name: "Início", url: `${SITE_URL}/` },
            { name: cat?.label ?? "Categoria", url },
          ]),
        ),
        ...(cat && count > 0 && !outOfRange
          ? [
              jsonLd(
                collectionSeo({
                  label: cat.label,
                  description,
                  url,
                  products: matchingProducts,
                }),
              ),
            ]
          : []),
      ],
    };
  },
  component: CategoriaPage,
  errorComponent: CategoriaError,
});

function CategoriaError({ reset }: { error: unknown; reset: () => void }) {
  const router = useRouter();
  return (
    <div className="mx-auto flex min-h-[40vh] max-w-[1300px] flex-col items-center justify-center gap-4 px-[5%] py-20 text-center">
      <p className="text-text-light">Não foi possível carregar esta categoria agora.</p>
      <button
        onClick={() => {
          router.invalidate();
          reset();
        }}
        className="bg-deep-green px-6 py-3 text-xs font-bold uppercase tracking-wider text-sand transition-colors hover:bg-gold hover:text-deep-green"
      >
        Tentar novamente
      </button>
    </div>
  );
}

function CategoriaLoadingState() {
  return (
    <section className="mobi-wrap py-8" role="status" aria-busy="true" aria-live="polite">
      <div className="mb-6 space-y-2">
        <div className="h-4 w-36 animate-pulse rounded bg-[#eee8de]" />
        <div className="h-9 w-56 animate-pulse rounded bg-[#eee8de]" />
      </div>
      <div className="mobi-grid" aria-hidden="true">
        {Array.from({ length: 4 }, (_, index) => (
          <div
            key={index}
            className="mobi-product animate-pulse overflow-hidden rounded-2xl border border-cacau/10 bg-white"
          >
            <div className="aspect-[4/3] bg-[#eee8de]" />
            <div className="space-y-3 p-4">
              <div className="h-3 w-1/2 rounded bg-[#eee8de]" />
              <div className="h-4 w-4/5 rounded bg-[#eee8de]" />
              <div className="h-3 w-2/3 rounded bg-[#eee8de]" />
            </div>
          </div>
        ))}
      </div>
      <p className="sr-only">Carregando categoria.</p>
    </section>
  );
}

function CategoriaPage() {
  const { slug } = Route.useParams();
  const navigate = useNavigate({ from: "/categoria/$slug" });
  const loaderProducts = Route.useLoaderData();
  const { data: produtos = loaderProducts } = useQuery({
    ...categoriaProdutosQueryOptions(slug),
    initialData: loaderProducts,
    staleTime: 60_000,
  });
  const {
    page,
    sort,
    minPrice,
    maxPrice,
    material,
    color,
    feature,
    dimension,
    widthMaxCm,
    heightMaxCm,
    depthClosedMaxCm,
    depthOpenMaxCm,
  } = parseCatalogUrlState(Route.useSearch());
  useLayoutEffect(() => {
    try {
      const saved = sessionStorage.getItem("mobi:catalog-return-position");
      if (!saved) return;
      sessionStorage.removeItem("mobi:catalog-return-position");
      const position = JSON.parse(saved) as {
        category?: unknown;
        page?: unknown;
        scrollY?: unknown;
      };
      if (
        position.category === slug &&
        position.page === page &&
        typeof position.scrollY === "number" &&
        Number.isFinite(position.scrollY)
      ) {
        window.requestAnimationFrame(() => window.scrollTo(0, position.scrollY as number));
      }
    } catch {
      sessionStorage.removeItem("mobi:catalog-return-position");
    }
  }, [page, slug]);
  return (
    <>
      <StoreCatalog
        key={slug}
        products={produtos}
        initialCategory={slug}
        requestedPage={page}
        initialFilters={{
          sort,
          minPrice,
          maxPrice,
          material,
          color,
          feature,
          dimension,
          widthMaxCm,
          heightMaxCm,
          depthClosedMaxCm,
          depthOpenMaxCm,
        }}
        shareCategory={{
          label: getCategory(slug)?.label ?? "móveis",
          url: categoryUrl(slug),
        }}
        onCatalogStateChange={(nextState, nextPage) => {
          void navigate({
            search: catalogUrlSearch(nextState, nextPage),
            replace: true,
            resetScroll: false,
          });
        }}
      />
      <section className="mobi-wrap py-8" aria-label={`Sobre ${getCategory(slug)?.label}`}>
        <h2 className="text-xl text-deep-green">Como escolher: {getCategory(slug)?.label}</h2>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-text-light">
          {categoryDescription(slug)}
        </p>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-text-light">
          Na Mobi você compra online sem pagar adiantado: o{" "}
          <strong className="font-semibold text-deep-green">pagamento é somente na entrega</strong>{" "}
          (Pix com desconto, dinheiro ou cartão em até 10x), com{" "}
          <strong className="font-semibold text-deep-green">
            frete grátis em até 7 dias úteis
          </strong>{" "}
          nas localidades atendidas em até 30 km de Nova Iguaçu (exceto Belford Roxo e áreas com
          restrição de acesso).
        </p>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
          <Link
            to="/moveis-nova-iguacu"
            className="inline-flex min-h-11 items-center text-sm text-deep-green underline underline-offset-4"
          >
            Móveis em Nova Iguaçu e região atendida
          </Link>
          <Link
            to="/moveis-pagamento-na-entrega"
            className="inline-flex min-h-11 items-center text-sm text-deep-green underline underline-offset-4"
          >
            Como funciona o pagamento na entrega
          </Link>
        </div>
      </section>
    </>
  );
}
