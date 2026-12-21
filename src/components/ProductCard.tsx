import { Link } from "@tanstack/react-router";
import { Heart, Sparkles, Star } from "lucide-react";
import { ImageWithFallback } from "@/components/ImageWithFallback";
import { ProductPriceDisplay } from "@/components/ProductPriceDisplay";
import { CATEGORIES, categoryMatches, MAX_INSTALLMENTS } from "@/lib/constants";
import {
  getCatalogColors,
  getCatalogDimensionLabel,
  getCatalogMaterials,
} from "@/lib/catalog-search";
import type { Produto } from "@/lib/products.functions";
import { cardQuote } from "@/lib/payment";
import { productDisplayPrice } from "@/lib/product-display-price";
import { resolveDisplayOldPrice } from "@/lib/price-reference";
import { useFavorites } from "@/lib/favorites-context";
export { productDisplayPrice } from "@/lib/product-display-price";

export type ProductBadge = "week" | "new";
export function ProductCard({
  produto,
  badge,
  returnPage,
  returnCategory,
  returnSearch,
}: {
  produto: Produto;
  badge?: ProductBadge;
  returnPage?: number;
  returnCategory?: string;
  returnSearch?: string;
}) {
  const { isFavorite, toggleFavorite } = useFavorites();
  const saved = isFavorite(produto.id);
  const price = productDisplayPrice(produto);
  const payment = cardQuote(price, MAX_INSTALLMENTS);
  const saveCatalogReturnPosition = () => {
    if (!returnPage || typeof window === "undefined") return;
    try {
      sessionStorage.setItem(
        "mobi:catalog-return-position",
        JSON.stringify({
          category: returnCategory ?? "__root__",
          page: returnPage,
          scrollY: window.scrollY,
        }),
      );
    } catch {
      // Navigation should still work if browser storage is unavailable.
    }
  };
  const hasPricedVariations = (produto.variacoes_preco ?? []).some(
    (variation) => variation.sale_price != null && variation.sale_price > 0,
  );
  const displayOldPrice = resolveDisplayOldPrice({
    oldPrice: hasPricedVariations ? 0 : produto.preco_antigo,
    currentPrice: price,
  });

  const category = CATEGORIES.find(
    (item) => item.slug !== "sala-de-estar" && categoryMatches(produto.categoria, item.slug),
  );
  const categoryLabel =
    category?.slug === "decoracao" ? "Decoração" : (category?.shortLabel ?? produto.categoria);
  const compactDimension = getCatalogDimensionLabel(produto)
    .replace(/\bProfundidade fechada:/gi, "Prof. fech.")
    .replace(/\bProfundidade aberta:/gi, "Prof. ab.")
    .replace(/\bProfundidade:/gi, "Prof.")
    .replace(/\bLargura:/gi, "Larg.")
    .replace(/\bAltura:/gi, "Alt.")
    .replace(/\bComprimento:/gi, "Comp.");
  const detail =
    [
      compactDimension,
      getCatalogMaterials(produto).slice(0, 2).join(" / "),
      getCatalogColors(produto).slice(0, 2).join(" / "),
    ]
      .filter(Boolean)
      .join(" · ") || produto.categoria;
  return (
    <article className="mobi-product">
      <div className="mobi-photo-wrap">
        <Link
          to="/produto/$id"
          params={{ id: produto.slug }}
          search={{
            ...(returnPage ? { returnPage } : {}),
            ...(returnCategory ? { returnCategory } : {}),
            ...(returnSearch ? { returnSearch } : {}),
          }}
          onClick={saveCatalogReturnPosition}
          className="mobi-photo"
          aria-label={`Ver ${produto.nome}`}
        >
          <ImageWithFallback
            src={produto.imagem_url}
            fallbackSrcs={produto.imagens}
            alt={produto.nome}
            loading="lazy"
          />
        </Link>
        <button
          type="button"
          className={`mobi-favorite-btn${saved ? " is-saved" : ""}`}
          aria-pressed={saved}
          aria-label={
            saved ? `Remover ${produto.nome} dos favoritos` : `Salvar ${produto.nome} nos favoritos`
          }
          onClick={() =>
            toggleFavorite({
              id: produto.id,
              slug: produto.slug,
              nome: produto.nome,
              categoria: categoryLabel,
              imagem_url: produto.imagem_url,
              preco_novo: price,
              preco_antigo: displayOldPrice,
            })
          }
        >
          <Heart
            size={18}
            strokeWidth={1.9}
            fill={saved ? "currentColor" : "none"}
            aria-hidden="true"
          />
        </button>
      </div>
      {badge && (
        <div className="mobi-badge-row">
          {
            <span className={`mobi-badge mobi-badge-${badge}`}>
              {badge === "new" ? (
                <Sparkles size={13} strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <Star size={13} strokeWidth={1.8} aria-hidden="true" />
              )}
              <span>{badge === "new" ? "Novo no catálogo" : "Escolha da semana"}</span>
            </span>
          }
        </div>
      )}
      <div className="mobi-product-body">
        <small>{categoryLabel}</small>
        <h3 title={produto.nome}>{produto.nome}</h3>
        <p className="mobi-detail" title={detail}>
          {detail}
        </p>
        <div className="mobi-price-panel">
          <ProductPriceDisplay
            oldPrice={displayOldPrice}
            price={price}
            payment={payment}
            layout="card"
          />
        </div>
        <Link
          to="/produto/$id"
          params={{ id: produto.slug }}
          search={{
            ...(returnPage ? { returnPage } : {}),
            ...(returnCategory ? { returnCategory } : {}),
            ...(returnSearch ? { returnSearch } : {}),
          }}
          onClick={saveCatalogReturnPosition}
          className="mobi-product-cta"
        >
          Ver detalhes
        </Link>
      </div>
    </article>
  );
}
