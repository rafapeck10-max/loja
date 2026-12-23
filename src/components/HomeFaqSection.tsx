import { ChevronDown } from "lucide-react";
import { HOMEPAGE_FAQS } from "@/lib/homepage-faqs";

export function HomeFaqSection() {
  return (
    <section className="mobi-home-faq mobi-wrap" aria-labelledby="mobi-home-faq-title">
      <div className="mobi-section-title">
        <div>
          <h2 id="mobi-home-faq-title">Dúvidas frequentes de quem compra pela primeira vez</h2>
          <p>Tudo o que você precisa saber sobre entrega grátis e pagamento só ao receber.</p>
        </div>
      </div>
      <div className="mobi-home-faq-grid">
        {HOMEPAGE_FAQS.map((faq) => (
          <details key={faq.question} className="mobi-home-faq-item group">
            <summary>
              <span>{faq.question}</span>
              <ChevronDown
                size={16}
                aria-hidden="true"
                className="shrink-0 text-price-green transition-transform duration-150 group-open:rotate-180"
              />
            </summary>
            <p>{faq.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
