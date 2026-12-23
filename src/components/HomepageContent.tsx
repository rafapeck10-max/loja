import { Link } from "@tanstack/react-router";
import { HeroCarouselView } from "./HeroCarouselView";
import { HomepageCategories } from "./HomepageCategories";
import { HomeCepBar } from "./HomeCepBar";
import { HomeBudgetStrip } from "./HomeBudgetStrip";
import { HomeHowItWorks } from "./HomeHowItWorks";
import { HomeFaqSection } from "./HomeFaqSection";
import { RecentlyViewedSection } from "./RecentlyViewedSection";
import { CreditCard, Truck, MessageCircle, ShieldCheck } from "lucide-react";
import { ImageWithFallback } from "./ImageWithFallback";
import { HomepageSectionOrder } from "./HomepageSectionOrder";
import { HomeProductSection } from "./HomeProductSection";

import { MAX_INSTALLMENTS, categoryMatches, WHATSAPP_URL } from "../lib/constants";
import { REGIONAL_STORE_PAGES } from "../lib/regional-pages";
import {
  defaultHomeSections,
  type HomeConfiguration,
  type HomeBanner,
} from "../lib/home-configuration";
import type { Produto } from "../lib/products.functions";
import type { PublishedHomePage } from "../lib/pages-shelves";
import type { ProductBadge } from "./ProductCard";
import { useHomeConfiguration } from "./HomeConfigurationContext";

/** Same renderer for storefront, full admin preview and locally applied revision. */
export function HomepageContent({
  products,
  sectionIds,
  configuration,
  banners,
  children,
  roomImages,
  publishedHomePage,
}: {
  products: Produto[];
  sectionIds: HomeConfiguration["sectionIds"];
  configuration?: HomeConfiguration | null;
  banners?: HomeBanner[];
  children?: React.ReactNode;
  roomImages?: import("../lib/homepage-room-categories").HomepageRoomImage[];
  publishedHomePage?: PublishedHomePage | null;
}) {
  const context = useHomeConfiguration(),
    config = configuration ?? context;
  const ids = sectionIds;
  const byId = new Map(products.map((p) => [p.id, p]));
  const sections = publishedHomePage?.sections ?? config?.sections ?? defaultHomeSections();
  const badges: Record<string, ProductBadge> = {};
  ids.new.forEach((id) => (badges[id] = "new"));
  ids.weekly.forEach((id) => (badges[id] = "week"));
  return (
    <HomepageSectionOrder
      sections={sections}
      renderSection={(section) => {
        if (section.id === "intro")
          return (
            <>
              <HeroCarouselView banners={config?.banners ?? banners} />
              <div className="mobi-home-benefits mobi-wrap" aria-label="Como comprar na Mobi">
                <span>
                  <Truck size={16} />
                  Frete grátis: Nova Iguaçu e região
                </span>
                <span>
                  <ShieldCheck size={16} />
                  Pague só na entrega (R$ 0 agora)
                </span>
                <span>
                  <CreditCard size={16} />
                  Cartão em até {MAX_INSTALLMENTS}x
                </span>
                <a href={WHATSAPP_URL} target="_blank" rel="noreferrer">
                  <MessageCircle size={16} />
                  Ajuda pelo WhatsApp
                </a>
              </div>
              <HomeCepBar />
              <HomepageCategories
                products={products}
                roomImages={roomImages}
                destinations={config?.navigation}
              />
              <HomeBudgetStrip />
              {children}
            </>
          );
        if (["weekly", "discovery", "new", "room"].includes(section.id))
          return (
            <HomeProductSection
              title={section.title}
              subtitle={section.subtitle}
              products={(ids[section.id as keyof typeof ids] ?? []).flatMap(
                (id) => byId.get(id) ?? [],
              )}
              badges={section.id === "weekly" || section.id === "new" ? {} : badges}
              category={section.id === "room" ? "sala-de-estar" : undefined}
            />
          );
        if (section.id === "inspiration") {
          const rooms = [
            { slug: "sala-de-estar", label: "Para a sala" },
            { slug: "dormitorios", label: "Para o quarto" },
          ].flatMap((room) => {
            const product = products.find((p) => categoryMatches(p.categoria, room.slug));
            return product ? [{ ...room, product }] : [];
          });
          if (!rooms.length) return null;
          return (
            <section className="mobi-room-highlights mobi-wrap">
              <div className="mobi-section-title">
                <div>
                  <h2>{section.title}</h2>
                  {section.subtitle && <p>{section.subtitle}</p>}
                </div>
              </div>
              <div>
                {rooms.map((room) => (
                  <Link
                    to="/categoria/$slug"
                    params={{ slug: room.slug }}
                    search={{ page: 1 }}
                    key={room.slug}
                  >
                    <ImageWithFallback
                      src={room.product.imagem_url}
                      alt={room.product.nome}
                      loading="lazy"
                    />
                    <span>
                      {room.label}
                      <small>Ver móveis →</small>
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          );
        }
        if (section.id === "catalog")
          return (
            <>
              <RecentlyViewedSection />
              <HomeHowItWorks />
              <HomeFaqSection />
              <section className="mobi-catalog-invite mobi-wrap">
                <div>
                  <h2>Móveis em Nova Iguaçu com pagamento na entrega e frete grátis.</h2>
                  <p>
                    Compare modelos, medidas e cores.{" "}
                    {config?.service.deliveryMessage ??
                      "Compre online sem pagar adiantado: frete grátis em até 7 dias úteis na região atendida (exceto Belford Roxo e áreas com restrição de acesso) e pagamento somente na entrega."}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs font-semibold text-deep-green">
                    <Link
                      to="/moveis-nova-iguacu"
                      className="inline-flex min-h-11 items-center underline underline-offset-4"
                    >
                      Nova Iguaçu
                    </Link>
                    {REGIONAL_STORE_PAGES.map((item) => (
                      <Link
                        key={item.slug}
                        to={item.path}
                        className="inline-flex min-h-11 items-center underline underline-offset-4"
                      >
                        {item.slug === "moveis-zona-oeste-rj" ? "Zona Oeste RJ" : item.cityName}
                      </Link>
                    ))}
                    <Link
                      to="/moveis-pagamento-na-entrega"
                      className="inline-flex min-h-11 items-center underline underline-offset-4"
                    >
                      Como funciona o pagamento na entrega
                    </Link>
                  </div>
                </div>
                <Link
                  to="/"
                  search={{ all: true, page: 1 }}
                  hash="catalogo"
                  className="mobi-primary"
                >
                  Explorar todo o catálogo
                </Link>
              </section>
            </>
          );
        return null;
      }}
    />
  );
}
