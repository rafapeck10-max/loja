import { Link } from "@tanstack/react-router";
import { ImageWithFallback } from "@/components/ImageWithFallback";
import { formatBRL, MAX_INSTALLMENTS } from "@/lib/constants";
import { cardQuote } from "@/lib/payment";
import { useFavorites } from "@/lib/favorites-context";

export function RecentlyViewedSection({ excludeId }: { excludeId?: string }) {
  const { recentlyViewed } = useFavorites();
  const items = recentlyViewed.filter((item) => item.id !== excludeId).slice(0, 4);

  if (!items.length) return null;

  return (
    <section className="mobi-shelf mobi-wrap" aria-labelledby="mobi-recently-viewed-title">
      <div className="mobi-section-title">
        <div>
          <h2 id="mobi-recently-viewed-title">Vistos recentemente</h2>
          <p>Retome de onde parou sem perder os modelos que você gostou.</p>
        </div>
      </div>
      <div className="mobi-recent-grid">
        {items.map((item) => {
          const payment = cardQuote(item.preco_novo, MAX_INSTALLMENTS);
          return (
            <Link
              key={item.id}
              to="/produto/$id"
              params={{ id: item.slug }}
              search={{}}
              className="mobi-recent-card"
            >
              <span className="mobi-recent-photo">
                <ImageWithFallback src={item.imagem_url} alt={item.nome} loading="lazy" />
              </span>
              <span className="mobi-recent-body">
                <small>{item.categoria}</small>
                <strong>{item.nome}</strong>
                <b>{formatBRL(item.preco_novo)} no Pix</b>
                <em>
                  ou {payment.count}x de {formatBRL(payment.approximateInstallment)}
                </em>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
