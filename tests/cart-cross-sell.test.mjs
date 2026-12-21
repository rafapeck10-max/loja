import assert from "node:assert/strict";
import test from "node:test";
import { pickCartComplements } from "../src/lib/cart-cross-sell.ts";

const catalog = [
  {
    id: "sofa-1",
    slug: "sofa-1",
    nome: "Sofá Gold",
    categoria: "Sofás",
    imagem_url: "https://example.com/sofa.jpg",
    preco_novo: 1500,
    status_estoque: "disponivel",
    variacoes_preco: [],
  },
  {
    id: "rack-1",
    slug: "rack-1",
    nome: "Rack Dakar",
    categoria: "Bancadas e Racks",
    imagem_url: "https://example.com/rack.jpg",
    preco_novo: 499,
    status_estoque: "disponivel",
    variacoes_preco: [],
  },
  {
    id: "painel-multi",
    slug: "painel-multi",
    nome: "Painel com opções",
    categoria: "Painéis para TVs",
    imagem_url: "https://example.com/painel.jpg",
    preco_novo: 600,
    status_estoque: "disponivel",
    variacoes_preco: [
      { sku: "1", name: "1,60m", sale_price: 600 },
      { sku: "2", name: "2,00m", sale_price: 800 },
    ],
  },
  {
    id: "poltrona-esgotada",
    slug: "poltrona-esgotada",
    nome: "Poltrona Esgotada",
    categoria: "Poltronas",
    imagem_url: "https://example.com/poltrona.jpg",
    preco_novo: 450,
    status_estoque: "esgotado",
    variacoes_preco: [],
  },
  {
    id: "mesa-lateral",
    slug: "mesa-lateral",
    nome: "Mesa Lateral",
    categoria: "Mesas Laterais",
    imagem_url: "https://example.com/mesa.jpg",
    preco_novo: 250,
    status_estoque: "disponivel",
    variacoes_preco: [],
  },
];

test("picks complementary room items and excludes cart, out-of-stock, and multi-priced variants", () => {
  const result = pickCartComplements([{ id: "sofa-1" }], catalog, 2);
  assert.deepEqual(
    result.map((item) => item.id),
    ["rack-1", "mesa-lateral"],
  );
});

test("returns empty array when cart or catalog is empty", () => {
  assert.deepEqual(pickCartComplements([], catalog, 2), []);
  assert.deepEqual(pickCartComplements([{ id: "sofa-1" }], [], 2), []);
});
