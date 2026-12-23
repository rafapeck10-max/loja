import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifySupplierPageResponse,
  filterAvailableCatalogProducts,
  isAllowedSupplierCheckUrl,
  isStockCheckStale,
  reconcileStockList,
  resolveSupplierPortalInfo,
  sortStockQueue,
  summarizeSupplierStock,
} from "../src/lib/stock-monitor.ts";

test("filterAvailableCatalogProducts drops esgotado and keeps other statuses", () => {
  const products = [
    { id: "1", status_estoque: "disponivel" },
    { id: "2", status_estoque: "esgotado" },
    { id: "3", status_estoque: "nao_verificado" },
    { id: "4", status_estoque: "revisar" },
    { id: "5", status_estoque: null },
    { id: "6" },
  ];
  assert.deepEqual(
    filterAvailableCatalogProducts(products).map((p) => p.id),
    ["1", "3", "4", "5", "6"],
  );
});

test("isAllowedSupplierCheckUrl allows public URLs including fc/fd domains and blocks private targets", () => {
  const allowed = [
    "https://alpoimdistribuidora.com.br/produto/sofa-bari/",
    "https://fcdistribuidora.com.br/item/1",
    "https://fdmoveis.com.br/catalogo",
    "http://exemplo-fornecedor.com.br/p/123",
  ];
  for (const url of allowed) {
    assert.equal(isAllowedSupplierCheckUrl(url), true, `Expected allowed: ${url}`);
  }

  const blocked = [
    "",
    "file:///etc/passwd",
    "ftp://alpoimdistribuidora.com.br/file",
    "http://localhost/admin",
    "http://127.0.0.1:8080/health",
    "http://10.0.0.1/internal",
    "http://172.16.0.1/internal",
    "http://192.168.1.1/router",
    "http://169.254.169.254/latest/meta-data/",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://[fc00::1]/",
    "http://[fd12::1]/",
    "http://[fe80::1]/",
    "http://[::ffff:127.0.0.1]/",
  ];
  for (const url of blocked) {
    assert.equal(isAllowedSupplierCheckUrl(url), false, `Expected blocked: ${url}`);
  }
});

test("classifySupplierPageResponse handles Glide, HTTP statuses, login, anti-bot, JSON-LD, and WooCommerce HTML", () => {
  assert.equal(
    classifySupplierPageResponse({
      url: "https://tropicalmoveis.glide.page/dl/da19fa",
      httpStatus: null,
    }).outcome,
    "manual_portal",
  );

  assert.equal(
    classifySupplierPageResponse({
      url: "https://alpoimdistribuidora.com.br/produto/x/",
      httpStatus: 404,
    }).outcome,
    "esgotado",
  );
  assert.equal(
    classifySupplierPageResponse({
      url: "https://alpoimdistribuidora.com.br/produto/x/",
      httpStatus: 410,
    }).outcome,
    "esgotado",
  );

  assert.equal(
    classifySupplierPageResponse({
      url: "https://srmoveisatacadao.com.br/novomilenio26/item/1",
      httpStatus: 401,
    }).outcome,
    "requires_login",
  );
  assert.equal(
    classifySupplierPageResponse({
      url: "https://srmoveisatacadao.com.br/novomilenio26/item/1",
      httpStatus: 403,
    }).outcome,
    "requires_login",
  );

  assert.equal(
    classifySupplierPageResponse({
      url: "https://alpoimdistribuidora.com.br/produto/privado/",
      finalUrl: "https://alpoimdistribuidora.com.br/minha-conta/",
      httpStatus: 200,
      html: "<html><body>Entrar</body></html>",
    }).outcome,
    "requires_login",
  );

  assert.equal(
    classifySupplierPageResponse({
      url: "https://srmoveisatacadao.com.br/novomilenio26/",
      httpStatus: 200,
      html: '<form><input type="password" name="senha" /></form>',
    }).outcome,
    "requires_login",
  );

  assert.equal(
    classifySupplierPageResponse({
      url: "https://alpoimdistribuidora.com.br/produto/x/",
      httpStatus: 200,
      html: "<html><title>Just a moment...</title></html>",
    }).outcome,
    "inconclusive",
  );

  assert.equal(
    classifySupplierPageResponse({
      url: "https://alpoimdistribuidora.com.br/produto/sofa/",
      httpStatus: 200,
      html: '<script type="application/ld+json">{"@type":"Product","offers":{"availability":"https://schema.org/OutOfStock"}}</script>',
    }).outcome,
    "esgotado",
  );

  assert.equal(
    classifySupplierPageResponse({
      url: "https://alpoimdistribuidora.com.br/produto/sofa/",
      httpStatus: 200,
      html: '<script type="application/ld+json">{"@type":"Product","offers":{"availability":"https://schema.org/InStock"}}</script>',
    }).outcome,
    "disponivel",
  );

  assert.equal(
    classifySupplierPageResponse({
      url: "https://alpoimdistribuidora.com.br/produto/rack/",
      httpStatus: 200,
      html: '<p class="stock out-of-stock">Fora de estoque</p>',
    }).outcome,
    "esgotado",
  );

  assert.equal(
    classifySupplierPageResponse({
      url: "https://alpoimdistribuidora.com.br/produto/rack/",
      httpStatus: 200,
      html: '<button class="single_add_to_cart_button button alt">Comprar</button>',
    }).outcome,
    "disponivel",
  );

  assert.equal(
    classifySupplierPageResponse({
      url: "https://alpoimdistribuidora.com.br/produto/rack/",
      httpStatus: 200,
      html: "<html><body><div>Catálogo sem sinal claro</div></body></html>",
    }).outcome,
    "inconclusive",
  );

  assert.equal(
    classifySupplierPageResponse({
      url: "https://alpoimdistribuidora.com.br/produto/rack/",
      httpStatus: null,
      errorMessage: "Tempo esgotado (7s)",
    }).outcome,
    "inconclusive",
  );
});

test("reconcileStockList supports mark_out and active_catalog with SKU, URL, name, CSV, and JSONL", () => {
  const catalog = [
    {
      id: "p1",
      nome: "Sofá Retrátil Bari 2,30m",
      slug: "sofa-retratil-bari-1024",
      sku: "SR-1024",
      fornecedor: "SR Móveis Atacadão",
      url_fornecedor: "https://srmoveisatacadao.com.br/novomilenio26/p/1024",
      status_estoque: "disponivel",
    },
    {
      id: "p2",
      nome: "Mesa de Jantar Helena 6 Lugares",
      slug: "mesa-helena-550",
      sku: "AL-55",
      fornecedor: "Alpoim Distribuidora",
      url_fornecedor: "https://alpoimdistribuidora.com.br/produto/mesa-helena/",
      status_estoque: "disponivel",
    },
    {
      id: "p3",
      nome: "Rack Ripado Orion 1,80m",
      slug: "rack-orion-889",
      sku: "TR-88",
      fornecedor: "Tropical Móveis",
      status_estoque: "esgotado",
    },
    {
      id: "p4",
      nome: "Poltrona Veludo Lisboa",
      slug: "poltrona-lisboa-777",
      sku: "TR-77",
      fornecedor: "Tropical Móveis",
      status_estoque: "disponivel",
    },
  ];

  // mark_out via plain lines (SKU + URL + unique name + unmatched)
  const outRes = reconcileStockList({
    products: catalog,
    mode: "mark_out",
    rawInput: [
      "SR-1024",
      "https://alpoimdistribuidora.com.br/produto/mesa-helena",
      "poltrona veludo lisboa",
      "ITEM-INEXISTENTE-999",
    ].join("\n"),
  });
  assert.deepEqual(outRes.matchedIds.sort(), ["p1", "p2", "p4"]);
  assert.deepEqual(outRes.unmatchedEntries, ["ITEM-INEXISTENTE-999"]);
  assert.deepEqual(
    outRes.proposedUpdates.map((u) => [u.id, u.nextStatus]).sort(),
    [
      ["p1", "esgotado"],
      ["p2", "esgotado"],
      ["p4", "esgotado"],
    ],
  );

  // mark_out via CSV with status column overriding availability
  const csvRes = reconcileStockList({
    products: catalog,
    mode: "mark_out",
    rawInput: ["sku;nome;status", "SR-1024;Sofá Bari;esgotado", "TR-88;Rack Orion;disponivel"].join(
      "\n",
    ),
  });
  assert.deepEqual(
    csvRes.proposedUpdates.map((u) => [u.id, u.nextStatus]).sort(),
    [
      ["p1", "esgotado"],
      ["p3", "disponivel"],
    ],
  );

  // active_catalog via JSONL keeping already-esgotado p3 intact when missingStatus = "revisar"
  const activeReview = reconcileStockList({
    products: catalog,
    mode: "active_catalog",
    missingStatus: "revisar",
    rawInput: [
      JSON.stringify({ sku: "SR-1024", availability: "InStock" }),
      JSON.stringify({ url: "https://alpoimdistribuidora.com.br/produto/mesa-helena/", status: "disponivel" }),
    ].join("\n"),
  });
  assert.deepEqual(activeReview.missingIds.sort(), ["p3", "p4"]);
  assert.deepEqual(
    activeReview.proposedUpdates.map((u) => [u.id, u.nextStatus]),
    [["p4", "revisar"]],
  );

  // active_catalog with missingStatus = "esgotado"
  const activeOut = reconcileStockList({
    products: catalog,
    mode: "active_catalog",
    missingStatus: "esgotado",
    rawInput: JSON.stringify([{ name: "Sofá Retrátil Bari 2,30m", availability: "em estoque" }]),
  });
  assert.deepEqual(
    activeOut.proposedUpdates.map((u) => [u.id, u.nextStatus]).sort(),
    [
      ["p2", "esgotado"],
      ["p4", "esgotado"],
    ],
  );
});

test("resolveSupplierPortalInfo, isStockCheckStale, summarizeSupplierStock, and sortStockQueue behave as expected", () => {
  assert.equal(resolveSupplierPortalInfo("Alpoim Distribuidora")?.mode, "public_or_login");
  assert.equal(resolveSupplierPortalInfo("tropical moveis")?.mode, "glide");
  assert.equal(resolveSupplierPortalInfo("SR Móveis Atacadão")?.mode, "login_portal");
  assert.equal(resolveSupplierPortalInfo("Fornecedor Desconhecido"), null);

  const now = Date.parse("2026-12-22T12:00:00Z");
  assert.equal(isStockCheckStale(null, now), true);
  assert.equal(isStockCheckStale("2026-12-01T12:00:00Z", now), true);
  assert.equal(isStockCheckStale("2026-12-20T12:00:00Z", now), false);

  const items = [
    {
      id: "a",
      nome: "Cadeira Alpha",
      fornecedor: "Alpoim Distribuidora",
      status_estoque: "disponivel",
      estoque_atualizado_em: "2026-12-20T12:00:00Z",
      url_fornecedor: "https://alpoimdistribuidora.com.br/p/a",
      vendas_ultimos_30_dias: 12,
    },
    {
      id: "b",
      nome: "Banco Beta",
      fornecedor: "Alpoim Distribuidora",
      status_estoque: "esgotado",
      estoque_atualizado_em: "2026-11-01T12:00:00Z",
      vendas_ultimos_30_dias: 2,
    },
    {
      id: "c",
      nome: "Armário Gama",
      fornecedor: "Tropical Móveis",
      status_estoque: "revisar",
      estoque_atualizado_em: null,
      vendas_ultimos_30_dias: 30,
    },
  ];

  const summaries = summarizeSupplierStock(items, now);
  assert.equal(summaries[0].key, "all");
  assert.equal(summaries[0].total, 3);
  assert.equal(summaries[0].disponivel, 1);
  assert.equal(summaries[0].esgotado, 1);
  assert.equal(summaries[0].revisar, 1);
  assert.equal(summaries[0].stale, 1); // esgotado item b is excluded from stale count
  assert.equal(summaries[0].withUrl, 1);
  assert.equal(summaries[1].label, "Alpoim Distribuidora");
  assert.equal(summaries[1].portal?.mode, "public_or_login");

  assert.deepEqual(
    sortStockQueue(items, "oldest-checked").map((x) => x.id),
    ["c", "b", "a"],
  );
  assert.deepEqual(
    sortStockQueue(items, "best-sellers").map((x) => x.id),
    ["c", "a", "b"],
  );
  assert.deepEqual(
    sortStockQueue(items, "needs-review").map((x) => x.id),
    ["c", "a", "b"],
  );
  assert.deepEqual(
    sortStockQueue(items, "name").map((x) => x.id),
    ["c", "b", "a"],
  );
});
