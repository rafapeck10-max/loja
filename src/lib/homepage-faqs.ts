import { MAX_INSTALLMENTS } from "./constants.ts";

export interface HomepageFaq {
  question: string;
  answer: string;
}

export const HOMEPAGE_FAQS: readonly HomepageFaq[] = [
  {
    question: "Como funciona o pagamento na entrega na Mobi?",
    answer: `Você escolhe os móveis pelo site sem pagar nada antecipado. Nossa equipe confirma o pedido pelo WhatsApp e o pagamento é feito somente na entrega: Pix com desconto à vista, dinheiro ou cartão em até ${MAX_INSTALLMENTS}x.`,
  },
  {
    question: "A Mobi entrega com frete grátis em Nova Iguaçu e região?",
    answer:
      "Sim. O frete é grátis em até 7 dias úteis em localidades elegíveis num raio de até 30 km de Nova Iguaçu (incluindo Nova Iguaçu, Mesquita, Nilópolis, São João de Meriti, Duque de Caxias, Queimados e bairros próximos das Zonas Oeste e Norte do Rio). Não entregamos em Belford Roxo nem em ruas com barricadas ou restrição de acesso.",
  },
  {
    question: "A Mobi tem loja física em Nova Iguaçu?",
    answer:
      "Não. A Mobi é uma loja 100% online com atendimento direto pelo WhatsApp, sem loja física ou showroom para visitação.",
  },
  {
    question: "Qual é o prazo de entrega e os móveis vão montados?",
    answer:
      "O prazo estimado é de até 7 dias úteis após a confirmação do pedido. Os móveis seguem embalados de fábrica para montagem conforme o manual por profissional qualificado; se desejar, podemos indicar um montador.",
  },
];
