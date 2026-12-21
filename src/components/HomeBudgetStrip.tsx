import { Link } from "@tanstack/react-router";
import { Tag } from "lucide-react";

const BUDGET_OPTIONS = [
  {
    id: "ate-500",
    label: "Até R$ 500",
    search: { all: true, maxPrice: 500, sort: "low" as const, page: 1 },
  },
  {
    id: "ate-1000",
    label: "Até R$ 1.000",
    search: { all: true, maxPrice: 1000, sort: "low" as const, page: 1 },
  },
  {
    id: "ate-1800",
    label: "Até R$ 1.800",
    search: { all: true, maxPrice: 1800, sort: "low" as const, page: 1 },
  },
  {
    id: "ofertas",
    label: "Ofertas com desconto",
    search: { ofertas: true, all: true, page: 1 },
    highlight: true,
  },
] as const;

export function HomeBudgetStrip() {
  return (
    <section className="mobi-budget-strip mobi-wrap" aria-label="Escolha pelo seu orçamento">
      <div className="mobi-budget-head">
        <h2>Escolha pelo seu orçamento</h2>
      </div>
      <nav className="mobi-budget-links" aria-label="Faixas de preço">
        {BUDGET_OPTIONS.map((option) => (
          <Link
            key={option.id}
            to="/"
            search={option.search}
            hash="catalogo"
            className={"highlight" in option && option.highlight ? "is-highlight" : ""}
          >
            {"highlight" in option && option.highlight ? (
              <Tag size={15} aria-hidden="true" />
            ) : null}
            <span>{option.label}</span>
          </Link>
        ))}
      </nav>
    </section>
  );
}
