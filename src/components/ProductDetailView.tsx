import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { Link } from "@tanstack/react-router";
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Expand,
  Heart,
  Minus,
  MoveDown,
  MoveHorizontal,
  Plus,
  Ruler,
  Share2,
  ShieldCheck,
  ShoppingCart,
  Truck,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ImageWithFallback } from "@/components/ImageWithFallback";
import { ProductCard } from "@/components/ProductCard";
import { ProductPriceDisplay } from "@/components/ProductPriceDisplay";
import { CepCoverageChecker } from "@/components/CepCoverageChecker";
import { RecentlyViewedSection } from "@/components/RecentlyViewedSection";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";
import { resolveDisplayOldPrice } from "@/lib/price-reference";
import {
  categoryMatches,
  formatBRL,
  MAX_INSTALLMENTS,
  SUBCATEGORIES,
  WHATSAPP_URL,
} from "@/lib/constants";
import { useCart } from "@/lib/cart-context";
import { useFavorites } from "@/lib/favorites-context";
import { parseProductPublicCopy, type DescriptionBlock } from "@/lib/product-copy";
import { cleanCatalogMeasurementText, isNoiseColorToken } from "@/lib/catalog-search";
import { cardQuote } from "@/lib/payment";
import { findColorImageIndex } from "@/lib/product-color-image";
import { productMeasurements } from "@/lib/product-measurements";
import { catalogUrlSearch, parseCatalogReturnSearch } from "@/lib/catalog-url-state";
import type { CepCoverageResult } from "@/lib/delivery-coverage";
import { buildProductWhatsappUrl } from "@/lib/product-whatsapp";
import { trackAddToCart, trackViewItem, trackWhatsAppClick } from "@/lib/analytics";
import type { Produto, ProductPriceVariation } from "@/lib/products.functions";

type ProductDetailViewProps = {
  product: Produto;
  catalogProducts?: Produto[];
  relatedProducts?: Produto[];
  returnPage?: number;
  returnCategory?: string;
  returnSearch?: string;
};

const VISIBLE_PRODUCT_THUMBNAILS = 6;

function priceOptionsFor(product: Produto) {
  return product.variacoes_preco.filter(
    (item): item is ProductPriceVariation & { sale_price: number } =>
      Boolean(
        item.sku &&
        item.name &&
        item.sale_price != null &&
        Number.isFinite(item.sale_price) &&
        item.sale_price > 0,
      ),
  );
}

function colorsFor(product: Produto) {
  return [
    ...new Set(
      (product.cores ?? [])
        .map((color) => color.trim())
        .filter((color) => color && !isNoiseColorToken(color)),
    ),
  ];
}

function bundleChoiceFor(product: Produto, sku?: string, colorName?: string) {
  const options = priceOptionsFor(product);
  const option =
    options.find((item) => item.sku === sku) ?? (options.length === 1 ? options[0] : null);
  const colors = options.length === 0 ? colorsFor(product) : [];
  const color =
    colors.find((item) => item === colorName) ?? (colors.length === 1 ? colors[0] : null);
  return {
    price:
      option?.sale_price ??
      (options.length ? Math.min(...options.map((item) => item.sale_price)) : product.preco_novo),
    variant: option?.name ?? null,
    color,
    ready: (options.length === 0 || Boolean(option)) && (colors.length < 2 || Boolean(color)),
  };
}

function galleryFor(product: Produto) {
  return Array.from(new Set([product.imagem_url, ...product.imagens])).filter((src) =>
    /^https?:\/\//i.test(src),
  );
}

function categorySlug(category: string) {
  return (
    SUBCATEGORIES.find((item) => categoryMatches(category, item.slug))?.slug ?? "sala-de-estar"
  );
}

export function ProductDetailView({
  product,
  catalogProducts,
  relatedProducts = [],
  returnPage,
  returnCategory,
  returnSearch,
}: ProductDetailViewProps) {
  const { addItem, openCart } = useCart();
  const { isFavorite, toggleFavorite, trackRecentProduct } = useFavorites();
  const saved = isFavorite(product.id);
  const [activeImage, setActiveImage] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [selectedSku, setSelectedSku] = useState<string | null>(null);
  const [selectedColor, setSelectedColor] = useState<string | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"pix" | "cash" | "card">("pix");
  const paymentTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [selectedBundleIds, setSelectedBundleIds] = useState<string[]>([]);
  const [bundleOptionSkus, setBundleOptionSkus] = useState<Record<string, string>>({});
  const [bundleColorNames, setBundleColorNames] = useState<Record<string, string>>({});
  const [resolvedCep, setResolvedCep] = useState<CepCoverageResult | null>(null);
  const [showMobileSticky, setShowMobileSticky] = useState(false);
  const buyActionsRef = useRef<HTMLDivElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const swipedImage = useRef(false);
  const { data: fetchedProducts = [] } = useQuery({
    queryKey: ["produtos", "bundles", ...(product.compre_junto_ids ?? [])],
    queryFn: async () => {
      const { getProdutosByIds } = await import("@/lib/products.functions");
      return getProdutosByIds({ data: { ids: product.compre_junto_ids ?? [] } });
    },
    enabled: !catalogProducts && Boolean(product.compre_junto_ids?.length),
    staleTime: 300_000,
  });

  const gallery = galleryFor(product);
  const images = gallery.length ? gallery : [""];
  const activePhoto = Math.min(activeImage, images.length - 1);
  const visibleGalleryImages = images.slice(0, VISIBLE_PRODUCT_THUMBNAILS);
  const hiddenGalleryImages = images.slice(VISIBLE_PRODUCT_THUMBNAILS);
  const allProducts = catalogProducts ?? fetchedProducts;
  const pricedOptions = priceOptionsFor(product);
  const selectedOption =
    pricedOptions.find((option) => option.sku === selectedSku) ?? pricedOptions[0] ?? null;
  const colors = colorsFor(product);
  const currentColor =
    pricedOptions.length === 0
      ? (colors.find((color) => color === selectedColor) ?? colors[0] ?? null)
      : null;
  const currentPrice = selectedOption?.sale_price ?? product.preco_novo;
  const displayOldPrice = resolveDisplayOldPrice({
    oldPrice: selectedOption ? 0 : product.preco_antigo,
    currentPrice,
  });
  const payment = cardQuote(currentPrice, MAX_INSTALLMENTS);
  const cleanedMedidas = cleanCatalogMeasurementText(product.medidas);
  const rawMeasurements = productMeasurements(product.medidas);
  const parsedCopy = useMemo(
    () =>
      parseProductPublicCopy({
        nome: product.nome,
        descricao: product.descricao,
        medidas: product.medidas,
      }),
    [product.nome, product.descricao, product.medidas],
  );
  const measurements =
    rawMeasurements.length > 0 ? rawMeasurements : parsedCopy.extractedMeasurements;
  const hasSupplementaryMeasurementText = Boolean(
    cleanedMedidas &&
    (measurements.length === 0 ||
      /\b(?:peso|volume|m[oó]dulo|assento|bra[cç]o|bancada|espelheira|a[eé]reo|balc[aã]o|paneleiro|mesa|cadeira|total)\b/i.test(
        cleanedMedidas,
      )),
  );
  const keyFacts =
    measurements.length > 0
      ? measurements
      : cleanedMedidas
        ? [{ label: "Medidas informadas", value: cleanedMedidas, icon: "ruler" as const }]
        : [];
  const { leadDescriptionBlocks, extraDescriptionBlocks } = useMemo(() => {
    const blocks = parsedCopy.blocks;
    if (blocks.length === 0) {
      return {
        leadDescriptionBlocks: [] as DescriptionBlock[],
        extraDescriptionBlocks: [] as DescriptionBlock[],
      };
    }
    const blockLength = (block: DescriptionBlock) =>
      block.kind === "list" ? block.items.join(" ").length : block.text.length;
    let total = 0;
    let splitIndex = 0;
    for (let i = 0; i < blocks.length; i += 1) {
      total += blockLength(blocks[i]);
      splitIndex = i + 1;
      if (total >= 650) break;
    }
    const remainingLength = blocks
      .slice(splitIndex)
      .reduce((sum, block) => sum + blockLength(block), 0);
    if (remainingLength <= 160) splitIndex = blocks.length;
    return {
      leadDescriptionBlocks: blocks.slice(0, splitIndex),
      extraDescriptionBlocks: blocks.slice(splitIndex),
    };
  }, [parsedCopy.blocks]);
  const reference = product.sku?.split("|")[0]?.trim();
  const hasCharacteristics = Boolean(
    cleanedMedidas || measurements.length || colors.length || pricedOptions.length || reference,
  );
  const returnContext = parseCatalogReturnSearch(returnSearch);
  const isRootCatalogReturn =
    !returnCategory && Boolean(returnContext.q || returnContext.ofertas || returnContext.all);
  const hasInformation = Boolean(
    parsedCopy.blocks.length || parsedCopy.disclaimers.length || hasCharacteristics,
  );
  const bundleProducts = useMemo(() => {
    const byId = new Map(allProducts.map((item) => [item.id, item]));
    return [...new Set(product.compre_junto_ids ?? [])]
      .slice(0, 3)
      .filter((id) => id !== product.id)
      .map((id) => byId.get(id))
      .filter((item): item is Produto => Boolean(item && item.preco_novo > 0 && item.imagem_url));
  }, [allProducts, product.compre_junto_ids, product.id]);
  const bundleChoice = (item: Produto) =>
    bundleChoiceFor(item, bundleOptionSkus[item.id], bundleColorNames[item.id]);
  const selectedBundleProducts = bundleProducts.filter(
    (item) => selectedBundleIds.includes(item.id) && bundleChoice(item).ready,
  );
  const bundleTotal =
    currentPrice * quantity +
    selectedBundleProducts.reduce((total, item) => total + bundleChoice(item).price, 0);
  const bundleCount = quantity + selectedBundleProducts.length;
  const bundleRelationsKey = (product.compre_junto_ids ?? []).join("|");

  useEffect(() => {
    setSelectedBundleIds([]);
    setBundleOptionSkus({});
    setBundleColorNames({});
  }, [product.id, bundleRelationsKey]);

  useEffect(() => {
    setActiveImage(0);
    setQuantity(1);
    setSelectedSku(null);
    setSelectedColor(null);
    setZoomOpen(false);
    setResolvedCep(null);
    setShowMobileSticky(false);
  }, [product.id]);

  useEffect(() => {
    const update = () => {
      const target = buyActionsRef.current;
      if (!target) {
        setShowMobileSticky(false);
        return;
      }
      const rect = target.getBoundingClientRect();
      setShowMobileSticky(rect.bottom < 120 && window.scrollY > 180);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [product.id]);

  useEffect(() => {
    trackViewItem({
      id: product.id,
      name: product.nome,
      category: product.categoria,
      price: product.preco_novo,
    });
    trackRecentProduct({
      id: product.id,
      slug: product.slug,
      nome: product.nome,
      categoria: product.categoria,
      imagem_url: product.imagem_url,
      preco_novo: product.preco_novo,
      preco_antigo: product.preco_antigo,
    });
  }, [
    product.id,
    product.slug,
    product.nome,
    product.categoria,
    product.imagem_url,
    product.preco_novo,
    product.preco_antigo,
    trackRecentProduct,
  ]);

  const isOutOfStock = product.status_estoque === "esgotado";
  const isVerifiedInStock = product.status_estoque === "disponivel";
  const whatsappHref = buildProductWhatsappUrl({
    productName: product.nome,
    variant: selectedOption?.name,
    color: currentColor,
    pixPrice: currentPrice,
    installmentCount: MAX_INSTALLMENTS,
    installmentValue: payment.approximateInstallment,
    cardTotal: payment.total,
    cepResult: resolvedCep,
  });

  const addToCart = () => {
    if (isOutOfStock) return;
    const matchedColorImgIdx = findColorImageIndex(images, currentColor);
    const cartImage =
      (matchedColorImgIdx >= 0 ? images[matchedColorImgIdx] : images[activePhoto]) ||
      product.imagem_url ||
      images[0];
    addItem({
      id: product.id,
      name: product.nome,
      price: currentPrice,
      cardPrice: payment.total,
      cardRateVerification: payment.rateVerification,
      paymentConfigId: payment.configId,
      installmentCount: MAX_INSTALLMENTS,
      img: cartImage,
      quantity,
      color: currentColor,
      variant: selectedOption?.name ?? null,
    });
    trackAddToCart({
      id: product.id,
      name: product.nome,
      category: product.categoria,
      price: currentPrice,
      quantity,
    });
  };

  const addBundleToCart = () => {
    addToCart();
    for (const item of selectedBundleProducts) {
      const option = bundleChoice(item);
      const quote = cardQuote(option.price, MAX_INSTALLMENTS);
      addItem({
        id: item.id,
        name: item.nome,
        price: option.price,
        cardPrice: quote.total,
        cardRateVerification: quote.rateVerification,
        paymentConfigId: quote.configId,
        installmentCount: MAX_INSTALLMENTS,
        img: item.imagem_url,
        quantity: 1,
        color: option.color,
        variant: option.variant,
      });
    }
    openCart();
  };

  const shareProduct = async () => {
    if (typeof window === "undefined") return;
    const url = new URL(
      `/produto/${encodeURIComponent(product.slug)}`,
      window.location.origin,
    ).toString();
    try {
      if (navigator.share) {
        await navigator.share({ title: product.nome, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      toast.success("Link do produto copiado.");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      try {
        await navigator.clipboard.writeText(url);
        toast.success("Link do produto copiado.");
      } catch {
        toast.error("Não foi possível copiar o link agora.");
      }
    }
  };

  const moveImage = (direction: -1 | 1) => {
    setActiveImage((current) => (current + direction + images.length) % images.length);
  };

  return (
    <div className="mobi-product-page mx-auto w-full min-w-0 max-w-[1280px] px-4 pb-10 pt-3 sm:px-6 lg:px-8 lg:pb-12 lg:pt-1.5">
      <nav
        aria-label="Caminho da página"
        className="mb-2 flex min-w-0 items-center gap-2 overflow-hidden text-xs text-text-light lg:mb-1.5"
      >
        <Link
          to="/"
          search={{}}
          className="inline-flex min-h-11 shrink-0 items-center text-inherit no-underline hover:text-price-green lg:min-h-7"
        >
          Início
        </Link>
        <span aria-hidden="true">/</span>
        {isRootCatalogReturn ? (
          <Link
            to="/"
            search={{
              ...(returnContext.q ? { q: returnContext.q } : {}),
              ...(returnContext.ofertas ? { ofertas: true } : {}),
              ...(returnContext.all ? { all: true } : {}),
              ...catalogUrlSearch(
                returnContext,
                returnPage ?? returnContext.page,
                returnContext.q ? "relevant" : "recommended",
              ),
            }}
            hash="catalogo"
            resetScroll={false}
            className="inline-flex min-h-11 shrink-0 items-center text-inherit no-underline hover:text-price-green lg:min-h-7"
          >
            {returnContext.q
              ? `Busca: “${returnContext.q}”`
              : returnContext.ofertas
                ? "Ofertas"
                : "Catálogo"}
          </Link>
        ) : (
          <Link
            to="/categoria/$slug"
            params={{ slug: returnCategory ?? categorySlug(product.categoria) }}
            search={catalogUrlSearch(returnContext, returnPage ?? returnContext.page)}
            resetScroll={false}
            className="inline-flex min-h-11 shrink-0 items-center text-inherit no-underline hover:text-price-green lg:min-h-7"
          >
            {product.categoria}
          </Link>
        )}
        <span aria-hidden="true">/</span>
        <span aria-current="page" className="truncate font-medium text-cacau">
          {product.nome}
        </span>
      </nav>

      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1.08fr)_minmax(390px,0.92fr)] lg:gap-8 xl:gap-10">
        <section
          aria-label="Fotos do produto"
          aria-roledescription="carrossel"
          className="mobi-product-gallery-column min-w-0"
        >
          <div className={`mobi-product-gallery-grid ${images.length > 1 ? "has-thumbnails" : ""}`}>
            {images.length > 1 && (
              <div className="mobi-product-thumbnails" aria-label="Miniaturas do produto">
                {visibleGalleryImages.map((src, index) => (
                  <button
                    key={`${src}-${index}`}
                    type="button"
                    aria-label={`Ver foto ${index + 1} de ${product.nome}`}
                    aria-pressed={activePhoto === index}
                    onClick={() => setActiveImage(index)}
                    className={`mobi-product-thumbnail ${activePhoto === index ? "is-active" : ""}`}
                  >
                    <ImageWithFallback src={src} fallbackSrcs={images} alt="" loading="lazy" />
                  </button>
                ))}
                {hiddenGalleryImages.length > 0 && (
                  <button
                    type="button"
                    aria-label={`Ver mais ${hiddenGalleryImages.length} fotos`}
                    aria-pressed={activePhoto >= VISIBLE_PRODUCT_THUMBNAILS}
                    onClick={() => {
                      setActiveImage(VISIBLE_PRODUCT_THUMBNAILS);
                      setZoomOpen(true);
                    }}
                    className={`mobi-product-thumbnail mobi-product-thumbnail-more ${
                      activePhoto >= VISIBLE_PRODUCT_THUMBNAILS ? "is-active" : ""
                    }`}
                  >
                    <ImageWithFallback
                      src={hiddenGalleryImages[0]}
                      fallbackSrcs={hiddenGalleryImages.slice(1)}
                      alt=""
                      loading="lazy"
                    />
                    <span className="mobi-product-thumbnail-more-count" aria-hidden="true">
                      +{hiddenGalleryImages.length}
                    </span>
                  </button>
                )}
              </div>
            )}

            <div
              className="mobi-product-image-frame"
              onClickCapture={(event) => {
                if (!swipedImage.current) return;
                event.preventDefault();
                event.stopPropagation();
                swipedImage.current = false;
              }}
              onKeyDown={(event) => {
                if (images.length < 2 || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
                event.preventDefault();
                moveImage(event.key === "ArrowRight" ? 1 : -1);
              }}
              onTouchStart={(event) => {
                const touch = event.changedTouches[0];
                touchStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
                swipedImage.current = false;
              }}
              onTouchEnd={(event) => {
                const start = touchStart.current;
                touchStart.current = null;
                const end = event.changedTouches[0];
                if (!start || !end || images.length < 2) return;
                const x = end.clientX - start.x;
                const y = end.clientY - start.y;
                if (Math.abs(x) < 44 || Math.abs(x) <= Math.abs(y) * 1.2) return;
                swipedImage.current = true;
                moveImage(x < 0 ? 1 : -1);
              }}
              onTouchCancel={() => {
                touchStart.current = null;
              }}
            >
              <button
                type="button"
                className="mobi-product-image-trigger"
                aria-label={`Ampliar foto ${activePhoto + 1} de ${product.nome}`}
                onClick={() => setZoomOpen(true)}
              >
                <ImageWithFallback
                  src={images[activePhoto]}
                  fallbackSrcs={images.filter((_, index) => index !== activePhoto)}
                  alt={`${product.nome} — foto ${activePhoto + 1}`}
                  className="mobi-product-main-image"
                  loading={activePhoto === 0 ? "eager" : "lazy"}
                  fetchPriority={activePhoto === 0 ? "high" : "auto"}
                />
                <span className="mobi-product-zoom-hint">
                  <Expand size={15} aria-hidden="true" /> Ampliar
                </span>
              </button>

              {images.length > 1 && (
                <>
                  <span className="mobi-product-image-count" aria-live="polite">
                    {activePhoto + 1} / {images.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Foto anterior"
                    onClick={() => moveImage(-1)}
                    className="mobi-product-gallery-arrow is-previous"
                  >
                    <ChevronLeft size={20} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Próxima foto"
                    onClick={() => moveImage(1)}
                    className="mobi-product-gallery-arrow is-next"
                  >
                    <ChevronRight size={20} aria-hidden="true" />
                  </button>
                </>
              )}

              <button
                type="button"
                aria-label="Compartilhar produto"
                onClick={() => void shareProduct()}
                className="mobi-product-share"
              >
                <Share2 size={17} aria-hidden="true" />
                <span>Compartilhar</span>
              </button>
            </div>

            {images.length > 1 && (
              <div className="mobi-product-image-dots" role="group" aria-label="Selecionar foto">
                {images.map((_, index) => (
                  <button
                    key={`photo-dot-${index}`}
                    type="button"
                    aria-label={`Ver foto ${index + 1} de ${images.length}`}
                    aria-pressed={activePhoto === index}
                    onClick={() => setActiveImage(index)}
                    className={activePhoto === index ? "is-active" : ""}
                  />
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="mobi-product-buy-column min-w-0" aria-label="Informações e compra">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-price-green">{product.categoria}</span>
            <button
              type="button"
              onClick={() =>
                toggleFavorite({
                  id: product.id,
                  slug: product.slug,
                  nome: product.nome,
                  categoria: product.categoria,
                  imagem_url: product.imagem_url,
                  preco_novo: currentPrice,
                  preco_antigo: displayOldPrice,
                })
              }
              aria-pressed={saved}
              className={`mobi-product-save-btn${saved ? " is-saved" : ""}`}
            >
              <Heart
                size={16}
                strokeWidth={1.9}
                fill={saved ? "currentColor" : "none"}
                aria-hidden="true"
              />
              <span>{saved ? "Salvo" : "Favoritar"}</span>
            </button>
          </div>
          <h1 className="mobi-product-title text-2xl font-semibold leading-tight text-deep-green sm:text-3xl lg:text-[26px] lg:leading-[1.2]">
            {product.nome}
          </h1>
          {reference ? <p className="mobi-product-reference">Referência: {reference}</p> : null}

          <div className="mobi-product-operation-note mt-2 flex items-center gap-2 rounded-lg border border-price-green/20 bg-price-green/5 px-3 py-1.5 text-sm text-deep-green">
            {resolvedCep?.status === "eligible" ? (
              <>
                <CheckCircle2 size={17} className="shrink-0 text-price-green" aria-hidden="true" />
                <span>
                  Frete grátis confirmado para{" "}
                  <strong>
                    {resolvedCep.address?.bairro ||
                      resolvedCep.address?.localidade ||
                      resolvedCep.cep}
                  </strong>{" "}
                  · Pague só na entrega
                </span>
              </>
            ) : (
              <>
                <ShieldCheck size={17} className="shrink-0 text-price-green" aria-hidden="true" />
                <span>Frete grátis em Nova Iguaçu e região · Pague só na entrega (R$ 0 agora)</span>
              </>
            )}
          </div>

          {pricedOptions.length > 0 && (
            <fieldset className="mt-3 border-0 p-0">
              <legend className="mb-1.5 text-sm font-semibold text-cacau">Opção do produto</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {pricedOptions.map((option) => {
                  const selected = selectedOption?.sku === option.sku;
                  return (
                    <button
                      key={option.sku}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedSku(option.sku)}
                      className={`mobi-product-option ${selected ? "is-selected" : ""}`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{option.name}</span>
                      </span>
                      <span className="shrink-0 text-sm font-semibold">
                        {formatBRL(option.sale_price ?? 0)}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-text-light">
                Confirme a opção e a disponibilidade com a Mobi antes de concluir o pedido.
              </p>
            </fieldset>
          )}

          {pricedOptions.length === 0 && colors.length === 1 && (
            <p className="mobi-product-color-summary">
              <span>Cor:</span>
              <strong className="mobi-product-color-name">{currentColor}</strong>
            </p>
          )}

          {pricedOptions.length === 0 && colors.length > 1 && (
            <fieldset className="mobi-product-colors">
              <legend>Cor{currentColor ? `: ${currentColor}` : ""}</legend>
              <div>
                {colors.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-pressed={currentColor === color}
                    className={`mobi-product-color ${currentColor === color ? "is-selected" : ""}`}
                    onClick={() => {
                      setSelectedColor(color);
                      const matched = findColorImageIndex(images, color);
                      if (matched >= 0) setActiveImage(matched);
                    }}
                  >
                    {color}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          <div className="mobi-product-price-panel mt-2.5 rounded-xl border border-[#e3dfd5] bg-white p-3.5 sm:p-4 lg:p-3">
            <ProductPriceDisplay
              oldPrice={displayOldPrice}
              price={currentPrice}
              payment={payment}
            />
            <button
              type="button"
              onClick={() => setPaymentOpen(true)}
              className="mobi-product-payment-link mt-1 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-price-green underline decoration-price-green/40 underline-offset-4 hover:decoration-price-green lg:min-h-8"
            >
              <CreditCard size={17} aria-hidden="true" /> Ver condições de pagamento
            </button>
            <p className="mobi-product-payment-note">
              Parcelamento de 1x a {MAX_INSTALLMENTS}x pelo mesmo total. Consulte a Mobi para outras
              bandeiras ou condições de cartão.
            </p>
            {isVerifiedInStock && (
              <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#edf4e9] px-3 py-1 text-xs font-semibold text-deep-green">
                Disponível para pedido
              </p>
            )}
            {isOutOfStock && (
              <p
                role="status"
                className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#f7ece8] px-3 py-1 text-xs font-semibold text-[#7a2e1d]"
              >
                Indisponível no momento
              </p>
            )}
          </div>

          <div ref={buyActionsRef} className="mobi-product-actions mt-2.5 grid gap-2">
            <div className="mobi-product-quantity-row flex flex-row items-end gap-2.5 sm:gap-3">
              <div className="shrink-0">
                <span className="mb-1 block text-sm font-semibold text-cacau">Quantidade</span>
                <div className="mobi-product-quantity-control" aria-label="Quantidade">
                  <button
                    type="button"
                    aria-label="Diminuir quantidade"
                    disabled={isOutOfStock || quantity <= 1}
                    onClick={() => setQuantity((value) => Math.max(1, value - 1))}
                  >
                    <Minus size={16} aria-hidden="true" />
                  </button>
                  <output aria-live="polite">{quantity}</output>
                  <button
                    type="button"
                    aria-label="Aumentar quantidade"
                    disabled={isOutOfStock}
                    onClick={() => setQuantity((value) => value + 1)}
                  >
                    <Plus size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
              {isOutOfStock ? (
                <button
                  type="button"
                  disabled
                  className="mobi-product-buy-now flex-1 cursor-not-allowed opacity-60"
                >
                  Indisponível no momento
                </button>
              ) : (
                <button type="button" onClick={addToCart} className="mobi-product-buy-now flex-1">
                  Fazer pedido
                </button>
              )}
            </div>
            {isOutOfStock ? (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noreferrer"
                onClick={() =>
                  trackWhatsAppClick({ source: "pdp_out_of_stock", productName: product.nome })
                }
                className="mobi-product-delivery-link inline-flex min-h-11 items-center justify-center rounded-md px-3 text-sm font-semibold"
              >
                Consultar opções similares pelo WhatsApp
              </a>
            ) : (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noreferrer"
                onClick={() =>
                  trackWhatsAppClick({ source: "pdp_cta_whatsapp", productName: product.nome })
                }
                className="mobi-product-whatsapp-secondary"
              >
                <WhatsAppIcon className="h-4 w-4 shrink-0" />
                <span>Tirar dúvida no WhatsApp</span>
              </a>
            )}
            <p>R$ 0 agora — você só paga quando receber (Pix, dinheiro ou cartão).</p>
          </div>

          <aside className="mobi-product-assembly" aria-label="Atenção à montagem">
            <h2>Atenção à montagem</h2>
            <p>
              O produto deve ser montado conforme o manual do fabricante por profissional
              qualificado. A Mobi não se responsabiliza por danos causados exclusivamente por
              montagem incorreta ou feita por pessoa não qualificada; esses danos podem não ser
              cobertos pela garantia do fabricante. Se desejar, podemos indicar um montador.
              Consulte disponibilidade e valores.
            </p>
          </aside>

          <section className="mobi-product-delivery mt-4 rounded-xl border border-cacau/10 bg-white p-4">
            <div className="flex items-start gap-3">
              <Truck size={20} className="mt-0.5 shrink-0 text-price-green" aria-hidden="true" />
              <div className="min-w-0">
                <h2 className="m-0 text-sm font-semibold text-deep-green">
                  Frete grátis na região atendida
                </h2>
                <p className="mb-0 mt-1 text-sm leading-relaxed text-text-light">
                  Entregamos com frete grátis em um raio de até 30 km a partir de Nova Iguaçu
                  (exceto Belford Roxo e áreas com restrição de acesso). Prazo estimado de até 7
                  dias úteis, com pagamento somente na entrega.
                </p>
              </div>
            </div>
            <div className="mt-3">
              <CepCoverageChecker productName={product.nome} onResolved={setResolvedCep} />
            </div>
            <a
              href={whatsappHref}
              target="_blank"
              rel="noreferrer"
              onClick={() =>
                trackWhatsAppClick({ source: "pdp_delivery", productName: product.nome })
              }
              className="mt-2.5 inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-price-green underline decoration-price-green/40 underline-offset-4 hover:decoration-price-green lg:min-h-8"
            >
              Dúvida sobre a entrega? Fale no WhatsApp
            </a>
          </section>

          <details className="mobi-pdp-first-visit group mt-3 rounded-xl border border-cacau/12 bg-[#faf8f3] px-4 py-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-deep-green [&::-webkit-details-marker]:hidden">
              <span>Primeira compra na Mobi? Veja como funciona em 3 passos</span>
              <ChevronDown
                size={16}
                className="shrink-0 text-price-green transition-transform duration-150 group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <ol className="mt-2.5 list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-text-light">
              <li>
                <strong className="font-semibold text-deep-green">
                  Peça sem pagar nada agora:
                </strong>{" "}
                clique em &ldquo;Fazer pedido&rdquo;, informe seu endereço e escolha como prefere
                pagar na entrega.
              </li>
              <li>
                <strong className="font-semibold text-deep-green">
                  Confirmamos pelo WhatsApp:
                </strong>{" "}
                nossa equipe valida a disponibilidade e combina a data da entrega com você.
              </li>
              <li>
                <strong className="font-semibold text-deep-green">
                  Receba grátis e pague ao receber:
                </strong>{" "}
                frete grátis em até 7 dias úteis em Nova Iguaçu e região atendida (exceto Belford
                Roxo e ruas com restrição de acesso), com Pix com desconto, dinheiro ou cartão em
                até {MAX_INSTALLMENTS}x.
              </li>
            </ol>
          </details>

          {(keyFacts.length > 0 || !cleanedMedidas) && (
            <section
              className="mobi-product-key-facts mt-3"
              aria-labelledby="mobi-product-facts-title"
            >
              <h2 id="mobi-product-facts-title">O que saber sobre este produto</h2>
              {keyFacts.length > 0 ? (
                <>
                  <div className="mobi-product-key-facts-grid">
                    {keyFacts.map((measure) => {
                      const Icon =
                        measure.icon === "horizontal"
                          ? MoveHorizontal
                          : measure.icon === "vertical"
                            ? MoveDown
                            : Ruler;
                      return (
                        <div className="mobi-product-key-fact" key={measure.label}>
                          <span className="mobi-product-key-fact-icon">
                            <Icon size={17} aria-hidden="true" />
                          </span>
                          <span>
                            <small>{measure.label}</small>
                            <strong>{measure.value}</strong>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <p className="mobi-product-facts-tip">
                    Dica: confira se as medidas passam pela porta, corredor ou elevador antes de
                    pedir.
                  </p>
                </>
              ) : (
                <p className="mobi-product-facts-missing">
                  {parsedCopy.blocks.length > 0
                    ? "Confira as informações completas na descrição abaixo ou confirme as medidas com a Mobi pelo WhatsApp."
                    : "As medidas deste móvel ainda não foram informadas."}
                </p>
              )}
              {hasInformation ? (
                <a href="#caracteristicas-produto">
                  {parsedCopy.blocks.length && hasCharacteristics
                    ? "Descrição e características"
                    : hasCharacteristics
                      ? "Ver características"
                      : "Ver descrição"}
                </a>
              ) : null}
            </section>
          )}
        </section>
      </div>

      {hasInformation && (
        <section className="mobi-product-information mt-8" id="caracteristicas-produto">
          {(parsedCopy.blocks.length > 0 || parsedCopy.disclaimers.length > 0) && (
            <section
              className="mobi-product-description-section"
              aria-labelledby="mobi-product-description-title"
            >
              <div className="mobi-product-section-heading">
                <div>
                  <p>Detalhes do móvel</p>
                  <h2 id="mobi-product-description-title">Descrição</h2>
                </div>
              </div>
              <div className="mobi-product-description-body">
                {leadDescriptionBlocks.map((block, index) =>
                  block.kind === "list" ? (
                    <ul className="mobi-product-description-list" key={`lead-list-${index}`}>
                      {block.items.map((item, itemIndex) => (
                        <li key={`lead-item-${index}-${itemIndex}`}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mobi-product-description-lead" key={`lead-para-${index}`}>
                      {block.text}
                    </p>
                  ),
                )}
              </div>
              {extraDescriptionBlocks.length > 0 && (
                <details className="mobi-product-description">
                  <summary>Ver descrição completa</summary>
                  <div className="mobi-product-description-rest">
                    {extraDescriptionBlocks.map((block, index) =>
                      block.kind === "list" ? (
                        <ul className="mobi-product-description-list" key={`rest-list-${index}`}>
                          {block.items.map((item, itemIndex) => (
                            <li key={`rest-item-${index}-${itemIndex}`}>{item}</li>
                          ))}
                        </ul>
                      ) : (
                        <p key={`rest-para-${index}`}>{block.text}</p>
                      ),
                    )}
                  </div>
                </details>
              )}
              {parsedCopy.disclaimers.length > 0 && (
                <p className="mobi-product-description-note">{parsedCopy.disclaimers.join(" ")}</p>
              )}
            </section>
          )}

          {hasCharacteristics && (
            <section
              className="mobi-product-characteristics"
              aria-labelledby="mobi-product-characteristics-title"
            >
              <div className="mobi-product-section-heading">
                <div>
                  <p>Informações cadastradas</p>
                  <h2 id="mobi-product-characteristics-title">Características do produto</h2>
                </div>
              </div>
              <div className="mobi-product-characteristics-grid">
                {(cleanedMedidas || measurements.length > 0) && (
                  <div className="mobi-product-characteristic-group">
                    <h3>Dimensões</h3>
                    <dl>
                      {measurements.length > 0 ? (
                        measurements.map((measure) => (
                          <div key={measure.label}>
                            <dt>{measure.label}</dt>
                            <dd>{measure.value}</dd>
                          </div>
                        ))
                      ) : (
                        <div>
                          <dt>Medidas informadas</dt>
                          <dd>{cleanedMedidas}</dd>
                        </div>
                      )}
                    </dl>
                    {measurements.length > 0 && hasSupplementaryMeasurementText ? (
                      <details className="mobi-product-measures-source">
                        <summary>Ver medidas informadas</summary>
                        <p>{cleanedMedidas}</p>
                      </details>
                    ) : null}
                  </div>
                )}
                {(colors.length > 0 || pricedOptions.length > 0 || reference) && (
                  <div className="mobi-product-characteristic-group">
                    <h3>Acabamento e opções</h3>
                    <dl>
                      {reference ? (
                        <div>
                          <dt>Referência</dt>
                          <dd>{reference}</dd>
                        </div>
                      ) : null}
                      {colors.length ? (
                        <div>
                          <dt>Cores informadas</dt>
                          <dd>{colors.join(", ")}</dd>
                        </div>
                      ) : null}
                      {pricedOptions.map((option) => (
                        <div key={option.sku}>
                          <dt>{option.name}</dt>
                          <dd>{formatBRL(option.sale_price ?? 0)}</dd>
                        </div>
                      ))}
                    </dl>
                    {colors.length > 0 ? (
                      <p>
                        As cores cadastradas não garantem disponibilidade imediata. Confirme a opção
                        com a Mobi.
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            </section>
          )}
        </section>
      )}

      {bundleProducts.length > 0 && (
        <section className="mobi-product-bundle mt-8" aria-labelledby="mobi-product-bundle-title">
          <div className="mobi-product-section-heading">
            <div>
              <p>Seleção da Mobi</p>
              <h2 id="mobi-product-bundle-title">Compre junto</h2>
            </div>
            <span>Escolha os complementos que quiser</span>
          </div>
          <div className="mobi-product-bundle-row">
            <article className="mobi-product-bundle-item is-current">
              <ImageWithFallback
                src={product.imagem_url || images[0]}
                fallbackSrcs={images}
                alt=""
                loading="lazy"
              />
              <div className="mobi-product-bundle-copy">
                <span>Este móvel</span>
                <strong>{product.nome}</strong>
                {selectedOption?.name || currentColor ? (
                  <small>{selectedOption?.name ?? currentColor}</small>
                ) : null}
                {quantity > 1 ? <small>{quantity} unidades · valor por unidade</small> : null}
                <b>{formatBRL(currentPrice)}</b>
              </div>
            </article>
            {bundleProducts.map((item) => {
              const option = bundleChoice(item);
              const itemOptions = priceOptionsFor(item);
              const itemColors = itemOptions.length === 0 ? colorsFor(item) : [];
              const selected = selectedBundleIds.includes(item.id) && option.ready;
              return (
                <article
                  className={`mobi-product-bundle-item ${selected ? "is-selected" : ""}`}
                  key={item.id}
                >
                  <label className="mobi-product-bundle-check">
                    <input
                      type="checkbox"
                      checked={selected}
                      disabled={!option.ready}
                      onChange={(event) =>
                        setSelectedBundleIds((ids) =>
                          event.target.checked
                            ? [...ids, item.id]
                            : ids.filter((id) => id !== item.id),
                        )
                      }
                      aria-label={`Incluir ${item.nome}${option.variant || option.color ? ` — ${option.variant ?? option.color}` : ""} por ${formatBRL(option.price)}`}
                      aria-describedby={!option.ready ? `bundle-choice-${item.id}` : undefined}
                    />
                    <ImageWithFallback
                      src={item.imagem_url}
                      fallbackSrcs={item.imagens}
                      alt=""
                      loading="lazy"
                    />
                  </label>
                  <div className="mobi-product-bundle-copy">
                    <span>Complemento</span>
                    <Link to="/produto/$id" params={{ id: item.slug }} search={{}}>
                      {item.nome}
                    </Link>
                    {itemOptions.length > 1 ? (
                      <label className="mobi-product-bundle-choice" id={`bundle-choice-${item.id}`}>
                        Opção
                        <select
                          aria-label={`Opção de ${item.nome}`}
                          value={bundleOptionSkus[item.id] ?? ""}
                          onChange={(event) =>
                            setBundleOptionSkus((values) => ({
                              ...values,
                              [item.id]: event.target.value,
                            }))
                          }
                        >
                          <option value="" disabled>
                            Escolha uma opção
                          </option>
                          {itemOptions.map((choice) => (
                            <option key={choice.sku} value={choice.sku}>
                              {choice.name} · {formatBRL(choice.sale_price)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : itemColors.length > 1 ? (
                      <label className="mobi-product-bundle-choice" id={`bundle-choice-${item.id}`}>
                        Cor / variação
                        <select
                          aria-label={`Cor de ${item.nome}`}
                          value={bundleColorNames[item.id] ?? ""}
                          onChange={(event) =>
                            setBundleColorNames((values) => ({
                              ...values,
                              [item.id]: event.target.value,
                            }))
                          }
                        >
                          <option value="" disabled>
                            Escolha uma cor
                          </option>
                          {itemColors.map((color) => (
                            <option key={color} value={color}>
                              {color}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : option.variant || option.color ? (
                      <small>{option.variant ?? option.color}</small>
                    ) : null}
                    <b>
                      {!option.ready && itemOptions.length > 1 ? "A partir de " : ""}
                      {formatBRL(option.price)}
                    </b>
                  </div>
                </article>
              );
            })}
            <aside className="mobi-product-bundle-total">
              <span>
                Total da seleção · {bundleCount} {bundleCount === 1 ? "item" : "itens"}
              </span>
              <strong>{formatBRL(bundleTotal)}</strong>
              <small>Valor à vista. Condições do cartão são calculadas por móvel.</small>
              <button type="button" onClick={addBundleToCart}>
                <ShoppingCart size={16} aria-hidden="true" /> Adicionar {bundleCount}{" "}
                {bundleCount === 1 ? "item" : "itens"}
              </button>
            </aside>
          </div>
        </section>
      )}

      {relatedProducts.length > 0 && (
        <section className="mobi-product-related mt-8" aria-labelledby="mobi-product-related-title">
          <div className="mobi-section-title">
            <div>
              <p className="mobi-section-kicker">Continue explorando</p>
              <h2 id="mobi-product-related-title">Outros móveis para o mesmo ambiente</h2>
            </div>
            <Link
              to="/categoria/$slug"
              params={{ slug: categorySlug(product.categoria) }}
              search={{}}
              className="mobi-section-link"
            >
              Ver mais de {product.categoria}
            </Link>
          </div>
          <div className="mobi-grid mobi-home-product-grid">
            {relatedProducts.map((item) => (
              <ProductCard key={item.id} produto={item} />
            ))}
          </div>
        </section>
      )}

      <RecentlyViewedSection excludeId={product.id} />

      <section className="mobi-product-faq mt-6" aria-labelledby="mobi-product-faq-title">
        <h2 id="mobi-product-faq-title" className="mobi-product-faq-title">
          Dúvidas frequentes antes de pedir
        </h2>
        <div className="mobi-product-legal">
          <details>
            <summary>Preciso pagar alguma coisa antes?</summary>
            <p>
              Não. O pedido no site gera apenas o protocolo para nossa equipe confirmar tudo pelo
              WhatsApp. O pagamento acontece somente na entrega (Pix com desconto, dinheiro ou
              cartão em até {MAX_INSTALLMENTS}x).
            </p>
          </details>
          <details>
            <summary>Qual o prazo e como agendamos a entrega?</summary>
            <p>
              O frete é grátis na área atendida (raio de até 30 km de Botafogo, Nova Iguaçu, exceto
              Belford Roxo e áreas com restrição de acesso), com prazo estimado de até 7 dias úteis.
              Confirmamos a janela de entrega pelo WhatsApp após o pedido.
            </p>
          </details>
          <details>
            <summary>Como funciona a montagem?</summary>
            <p>
              Os móveis seguem embalados de fábrica para montagem conforme o manual por profissional
              qualificado. Se precisar, podemos indicar um montador na região sob consulta de
              disponibilidade e valores.
            </p>
          </details>
          <details>
            <summary>E se eu precisar trocar ou acionar garantia?</summary>
            <p>
              Compras online têm 7 dias corridos após o recebimento para devolução ou troca (CDC,
              art. 49) e garantia legal de 90 dias para defeitos de fabricação (CDC, art. 26). É só
              chamar no WhatsApp com o código do pedido.
            </p>
          </details>
        </div>
      </section>

      <div
        className={`mobi-product-sticky${showMobileSticky ? " is-visible" : ""}`}
        aria-label="Compra rápida"
        aria-hidden={!showMobileSticky}
      >
        <div className="min-w-0">
          <span className="block text-[11px] leading-tight text-text-light">
            {isOutOfStock ? "Status" : "À vista"}
          </span>
          <strong className="block truncate text-base font-bold leading-tight text-deep-green">
            {isOutOfStock ? "Indisponível" : formatBRL(currentPrice)}
          </strong>
        </div>
        <button
          type="button"
          disabled={isOutOfStock}
          tabIndex={showMobileSticky ? 0 : -1}
          onClick={addToCart}
          className={`mobi-product-sticky-button${isOutOfStock ? " cursor-not-allowed opacity-60" : ""}`}
        >
          {isOutOfStock ? "Indisponível" : "Fazer pedido"}
        </button>
      </div>

      <Dialog.Root open={zoomOpen} onOpenChange={setZoomOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="mobi-product-dialog-overlay" />
          <Dialog.Content
            className="mobi-product-zoom-dialog"
            onKeyDown={(event) => {
              if (images.length < 2 || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
              event.preventDefault();
              moveImage(event.key === "ArrowRight" ? 1 : -1);
            }}
          >
            <Dialog.Title className="sr-only">Foto ampliada de {product.nome}</Dialog.Title>
            <Dialog.Description className="sr-only">
              Use as setas para passar as fotos. Pressione Escape para fechar.
            </Dialog.Description>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Fechar foto ampliada"
                className="mobi-product-dialog-close"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </Dialog.Close>
            <ImageWithFallback
              src={images[activePhoto]}
              fallbackSrcs={images.filter((_, index) => index !== activePhoto)}
              alt={`${product.nome} — foto ampliada ${activePhoto + 1}`}
              className="mobi-product-zoom-image"
            />
            {images.length > 1 && (
              <div className="mobi-product-zoom-controls">
                <button type="button" aria-label="Foto anterior" onClick={() => moveImage(-1)}>
                  <ChevronLeft size={19} aria-hidden="true" />
                </button>
                <span>
                  {activePhoto + 1} de {images.length}
                </span>
                <button type="button" aria-label="Próxima foto" onClick={() => moveImage(1)}>
                  <ChevronRight size={19} aria-hidden="true" />
                </button>
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={paymentOpen} onOpenChange={setPaymentOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="mobi-product-dialog-overlay" />
          <Dialog.Content className="mobi-product-payment-dialog">
            <div className="mobi-product-payment-header">
              <div>
                <Dialog.Title className="m-0 text-xl font-semibold text-deep-green">
                  Formas de pagamento
                </Dialog.Title>
                <Dialog.Description className="mt-1 text-sm text-text-light">
                  Condições usadas no preço deste móvel.
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Fechar formas de pagamento"
                  className="mobi-product-dialog-close-inline"
                >
                  <X size={19} aria-hidden="true" />
                </button>
              </Dialog.Close>
            </div>
            <div
              className="mobi-product-payment-tabs"
              role="tablist"
              aria-label="Meio de pagamento"
            >
              {(["pix", "cash", "card"] as const).map((method, index) => (
                <button
                  key={method}
                  ref={(element) => {
                    paymentTabRefs.current[index] = element;
                  }}
                  type="button"
                  role="tab"
                  id={`mobi-payment-tab-${method}`}
                  aria-controls="mobi-payment-panel"
                  aria-selected={paymentMethod === method}
                  tabIndex={paymentMethod === method ? 0 : -1}
                  onClick={() => setPaymentMethod(method)}
                  onKeyDown={(event) => {
                    const methods = ["pix", "cash", "card"] as const;
                    const next =
                      event.key === "ArrowRight"
                        ? (index + 1) % methods.length
                        : event.key === "ArrowLeft"
                          ? (index - 1 + methods.length) % methods.length
                          : event.key === "Home"
                            ? 0
                            : event.key === "End"
                              ? methods.length - 1
                              : -1;
                    if (next < 0) return;
                    event.preventDefault();
                    setPaymentMethod(methods[next]);
                    paymentTabRefs.current[next]?.focus();
                  }}
                >
                  {method === "pix" ? "Pix" : method === "cash" ? "Dinheiro" : "Cartão"}
                </button>
              ))}
            </div>
            <div
              className="mobi-product-payment-detail"
              role="tabpanel"
              id="mobi-payment-panel"
              aria-labelledby={`mobi-payment-tab-${paymentMethod}`}
              tabIndex={0}
            >
              {paymentMethod === "card" ? (
                <>
                  <span className="text-sm text-text-light">Até {MAX_INSTALLMENTS} parcelas</span>
                  <strong>
                    {MAX_INSTALLMENTS}x de {formatBRL(payment.approximateInstallment)}
                  </strong>
                  <span className="text-sm text-cacau">
                    Total no cartão: {formatBRL(payment.total)}
                  </span>
                  <span className="text-xs text-text-light">
                    Parcelamento de 1x a {MAX_INSTALLMENTS}x pelo mesmo total. Consulte outras
                    condições com a Mobi.
                  </span>
                </>
              ) : (
                <>
                  <span className="text-sm text-text-light">
                    Valor à vista no {paymentMethod === "pix" ? "Pix" : "dinheiro"}
                  </span>
                  <strong>{formatBRL(currentPrice)}</strong>
                  <span className="text-sm text-cacau">
                    Pagamento combinado na entrega com a Mobi.
                  </span>
                </>
              )}
            </div>
            <Dialog.Close asChild>
              <button type="button" className="mobi-product-payment-close">
                Fechar
              </button>
            </Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
