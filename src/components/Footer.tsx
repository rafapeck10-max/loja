import { CreditCard, Truck } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { MobiliLogo } from "@/components/MobiliLogo";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";
import { PixIcon } from "@/components/PixIcon";
import { MAX_INSTALLMENTS, WHATSAPP_DISPLAY, WHATSAPP_URL } from "@/lib/constants";
import { PUBLIC_HELP_PAGES } from "@/lib/public-help-pages";
import { REGIONAL_STORE_PAGES } from "@/lib/regional-pages";
import { useHomeConfiguration } from "./HomeConfigurationContext";

export function Footer() {
  const configuration = useHomeConfiguration();
  const helpPages = configuration?.content?.pages?.length
    ? configuration.content.pages
    : PUBLIC_HELP_PAGES;
  return (
    <footer className="border-t border-gold/40 bg-deep-green text-sand">
      <div className="mx-auto grid max-w-[1300px] gap-5 px-4 py-7 sm:grid-cols-2 sm:gap-8 sm:px-8 sm:py-10 lg:grid-cols-4">
        <section>
          <Link
            to="/"
            search={{}}
            aria-label="Mobi — voltar ao início"
            className="mb-3 inline-flex"
          >
            <MobiliLogo className="h-[46px] w-[106px]" />
          </Link>
          <p className="max-w-sm text-sm leading-relaxed text-sand/85">
            Móveis que combinam com a sua vida.{" "}
            {configuration?.service.regionMessage ?? "Atendemos Nova Iguaçu e regiões próximas."}{" "}
            Atendimento online, sem loja física para visitação.
          </p>
          <Link
            to="/moveis-nova-iguacu"
            className="mt-3 inline-flex min-h-11 items-center text-sm text-sand underline underline-offset-4"
          >
            Móveis e atendimento em Nova Iguaçu
          </Link>
          <br />
          <Link
            to="/moveis-pagamento-na-entrega"
            className="inline-flex min-h-11 items-center text-sm text-sand underline underline-offset-4"
          >
            Móveis com pagamento na entrega
          </Link>
          <nav aria-label="Cidades atendidas com frete grátis" className="mt-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gold">
              Frete grátis na região:
            </p>
            <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
              {REGIONAL_STORE_PAGES.map((item) => (
                <li key={item.slug}>
                  <Link
                    to={item.path}
                    className="inline-flex min-h-9 items-center text-xs text-sand/90 underline underline-offset-4 hover:text-sand"
                  >
                    {item.slug === "moveis-zona-oeste-rj" ? "Zona Oeste RJ" : item.cityName}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <p className="mt-3 flex items-center gap-2 text-xs font-semibold text-gold">
            <Truck className="h-5 w-5 shrink-0" /> Pague somente na entrega
          </p>
        </section>
        <section className="border-t border-white/10 pt-4 sm:border-0 sm:pt-0">
          <nav aria-label="Informações e ajuda">
            <h2 className="mb-1 text-sm text-gold">Informações e ajuda</h2>
            <ul className="flex flex-col">
              <li>
                <Link
                  to="/ajuda"
                  className="inline-flex min-h-11 items-center text-xs text-sand underline underline-offset-4"
                >
                  Central de ajuda
                </Link>
              </li>
              {helpPages.map((page) => (
                <li key={page.id}>
                  <Link
                    to="/ajuda/$slug"
                    params={{ slug: page.slug }}
                    className="inline-flex min-h-11 items-center text-xs text-sand underline underline-offset-4"
                  >
                    {page.title}
                  </Link>
                </li>
              ))}
              {!!configuration?.content?.articles?.length && (
                <li>
                  <Link
                    to="/inspiracao"
                    className="inline-flex min-h-11 items-center text-xs text-sand underline underline-offset-4"
                  >
                    Inspiração
                  </Link>
                </li>
              )}
            </ul>
          </nav>
        </section>
        <section className="border-t border-white/10 pt-4 sm:border-0 sm:pt-0">
          <h2 className="mb-2 text-sm text-gold">Fale com a Mobi</h2>
          <a
            href={WHATSAPP_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-sand underline underline-offset-4"
          >
            <WhatsAppIcon className="h-5 w-5 shrink-0" /> {WHATSAPP_DISPLAY}
          </a>
          <p className="mt-1 text-xs leading-6 text-sand/80">
            Segunda a sexta: 08h às 18h
            <br />
            Sábado: 09h às 14h
          </p>
        </section>
        <section className="border-t border-white/10 pt-4 sm:border-0 sm:pt-0">
          <h2 className="mb-2 text-sm text-gold">Pagamento na entrega</h2>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <span className="flex items-center gap-2">
              <PixIcon className="h-6 w-6 shrink-0 text-gold" /> PIX com desconto
            </span>
            <span className="flex items-center gap-2">
              <CreditCard className="h-6 w-6 shrink-0 text-gold" /> Cartão até {MAX_INSTALLMENTS}x
            </span>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-sand/80">
            Confira o total parcelado na página de cada produto.{" "}
            {configuration?.service.deliveryMessage ??
              "Frete grátis em até 7 dias úteis na região atendida (raio de 30 km de Nova Iguaçu, exceto Belford Roxo e áreas com restrição de acesso)."}
          </p>
          {configuration?.service.assemblyMessage && (
            <p className="mt-2 text-xs leading-relaxed text-sand/80">
              {configuration.service.assemblyMessage}
            </p>
          )}
        </section>
      </div>
      <div className="border-t border-white/10 px-4 py-4 text-center text-xs text-sand/70">
        © {new Date().getFullYear()} Mobi. Todos os direitos reservados.
      </div>
    </footer>
  );
}
