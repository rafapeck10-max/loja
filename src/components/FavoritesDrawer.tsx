import * as Dialog from "@radix-ui/react-dialog";
import { Link } from "@tanstack/react-router";
import { Heart, Trash2, X } from "lucide-react";
import { ImageWithFallback } from "@/components/ImageWithFallback";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";
import { formatBRL, MAX_INSTALLMENTS } from "@/lib/constants";
import { cardQuote } from "@/lib/payment";
import { useFavorites } from "@/lib/favorites-context";
import {
  buildFavoritesMobiWhatsappUrl,
  buildFavoritesShareWhatsappUrl,
} from "@/lib/shopper-memory";
import { trackWhatsAppClick } from "@/lib/analytics";

export function FavoritesDrawer() {
  const { favorites, favoritesOpen, closeFavorites, removeFavorite, clearFavorites } =
    useFavorites();

  return (
    <Dialog.Root
      open={favoritesOpen}
      onOpenChange={(open) => {
        if (!open) closeFavorites();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[1001] bg-black/50" />
        <Dialog.Content
          aria-describedby="mobi-favorites-description"
          className="fixed right-0 top-0 z-[1002] flex h-full w-full max-w-[420px] flex-col bg-sand shadow-drawer"
        >
          <Dialog.Description id="mobi-favorites-description" className="sr-only">
            Seus móveis salvos para comparar ou compartilhar no WhatsApp.
          </Dialog.Description>
          <div className="flex items-center justify-between border-b border-gold/30 bg-deep-green px-6 py-5">
            <div className="flex items-center gap-2.5">
              <Heart className="h-5 w-5 text-gold" aria-hidden="true" />
              <Dialog.Title className="text-2xl text-gold">
                Favoritos{favorites.length ? ` (${favorites.length})` : ""}
              </Dialog.Title>
            </div>
            <button
              type="button"
              onClick={closeFavorites}
              aria-label="Fechar favoritos"
              className="flex min-h-11 min-w-11 items-center justify-center text-gold transition-colors hover:text-sand"
            >
              <X className="h-6 w-6" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-4">
            {favorites.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-text-light">
                <Heart className="h-12 w-12 text-gold/60" aria-hidden="true" />
                <p className="text-sm font-medium text-cacau">
                  Você ainda não salvou nenhum móvel.
                </p>
                <p className="max-w-xs text-xs leading-relaxed">
                  Toque no coração nos produtos para comparar depois ou enviar a lista no WhatsApp.
                </p>
                <Link
                  to="/"
                  search={{ all: true, page: 1 }}
                  hash="catalogo"
                  onClick={closeFavorites}
                  className="mt-2 inline-flex min-h-11 items-center justify-center bg-deep-green px-5 text-xs font-bold uppercase tracking-[1.2px] text-sand no-underline transition-colors hover:bg-gold hover:text-deep-green"
                >
                  Explorar catálogo
                </Link>
              </div>
            ) : (
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs text-text-light">
                    {favorites.length} {favorites.length === 1 ? "móvel salvo" : "móveis salvos"}
                  </span>
                  <button
                    type="button"
                    onClick={clearFavorites}
                    className="inline-flex min-h-11 items-center text-xs font-semibold text-text-light underline underline-offset-4 hover:text-destructive"
                  >
                    Limpar lista
                  </button>
                </div>
                {favorites.map((item) => {
                  const payment = cardQuote(item.preco_novo, MAX_INSTALLMENTS);
                  return (
                    <div
                      key={item.id}
                      className="flex gap-3.5 border-b border-cacau/10 py-3.5 last:border-b-0"
                    >
                      <Link
                        to="/produto/$id"
                        params={{ id: item.slug }}
                        search={{}}
                        onClick={closeFavorites}
                        className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded bg-white p-1"
                      >
                        <ImageWithFallback
                          src={item.imagem_url}
                          alt={item.nome}
                          className="h-full w-full object-contain"
                        />
                      </Link>
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <Link
                          to="/produto/$id"
                          params={{ id: item.slug }}
                          search={{}}
                          onClick={closeFavorites}
                          className="line-clamp-2 font-sans text-sm font-semibold leading-snug text-cacau no-underline hover:text-deep-green"
                        >
                          {item.nome}
                        </Link>
                        <strong className="text-sm font-bold text-price-green">
                          {formatBRL(item.preco_novo)} no Pix
                        </strong>
                        <span className="text-[11px] text-text-light">
                          Cartão: até {payment.count}x de{" "}
                          {formatBRL(payment.approximateInstallment)} ({formatBRL(payment.total)})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeFavorite(item.id)}
                        aria-label={`Remover ${item.nome} dos favoritos`}
                        className="flex h-11 w-11 shrink-0 items-center justify-center self-center text-text-light transition-colors hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {favorites.length > 0 && (
            <div className="space-y-2 border-t border-cacau/10 bg-white px-6 py-5">
              <a
                href={buildFavoritesMobiWhatsappUrl(favorites)}
                target="_blank"
                rel="noreferrer"
                onClick={() => trackWhatsAppClick({ source: "favorites_mobi" })}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded bg-whatsapp px-4 py-3 text-xs font-bold uppercase tracking-[1px] text-white no-underline hover:brightness-110"
              >
                <WhatsAppIcon className="h-4 w-4 shrink-0" />
                Pedir ajuda da Mobi no WhatsApp
              </a>
              <a
                href={buildFavoritesShareWhatsappUrl(favorites)}
                target="_blank"
                rel="noreferrer"
                onClick={() => trackWhatsAppClick({ source: "favorites_share" })}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded border border-deep-green/25 bg-white px-4 py-2.5 text-xs font-bold uppercase tracking-[1px] text-deep-green no-underline hover:border-deep-green hover:bg-[#f4f6f1]"
              >
                Enviar lista para família no WhatsApp
              </a>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
