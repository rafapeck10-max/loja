import { MessageCircle, Sofa, Truck } from "lucide-react";

const STEPS = [
  {
    step: "1",
    title: "Escolha no site",
    description: "Compare medidas, fotos e valores à vista no Pix ou cartão.",
    icon: Sofa,
  },
  {
    step: "2",
    title: "Combinamos pelo WhatsApp",
    description: "Registre seu protocolo sem pagar nada agora e confirme a data.",
    icon: MessageCircle,
  },
  {
    step: "3",
    title: "Receba grátis e pague na entrega",
    description: "Frete grátis na região atendida em até 7 dias úteis.",
    icon: Truck,
  },
] as const;

export function HomeHowItWorks() {
  return (
    <section className="mobi-how-it-works mobi-wrap" aria-labelledby="mobi-how-it-works-title">
      <div className="mobi-section-title">
        <div>
          <h2 id="mobi-how-it-works-title">Como funciona comprar na Mobi</h2>
          <p>Compra 100% online em Nova Iguaçu e região, sem pagamento antecipado.</p>
        </div>
      </div>
      <ol className="mobi-how-grid">
        {STEPS.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.step} className="mobi-how-card">
              <div className="mobi-how-card-head">
                <span className="mobi-how-number" aria-hidden="true">
                  {item.step}
                </span>
                <Icon size={20} className="mobi-how-icon" aria-hidden="true" />
              </div>
              <h3>{item.title}</h3>
              <p>{item.description}</p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
