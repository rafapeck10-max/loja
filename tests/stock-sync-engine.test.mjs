import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyTropicalAvailabilityTexts,
  extractGlideRowId,
  extractImageFileKey,
  extractOpaqueGlideTropicalRows,
  extractReferenceTokens,
  fetchAlpoimPublicCatalog,
  matchesCanonicalSupplier,
  parseAlpoimStoreProducts,
  parseSrMoveisRecords,
  parseTropicalPayloadRecords,
  planSupplierStockSync,
} from "../src/lib/stock-sync-engine.ts";

test("matchesCanonicalSupplier and token/image extractors normalize supplier data accurately", () => {
  assert.equal(matchesCanonicalSupplier("Alpoim Distribuidora", "alpoim"), true);
  assert.equal(matchesCanonicalSupplier("tropical moveis", "tropical"), true);
  assert.equal(matchesCanonicalSupplier("SR Móveis Atacadão", "sr-moveis"), true);
  assert.equal(matchesCanonicalSupplier("Novo Milênio", "sr-moveis"), true);
  assert.equal(matchesCanonicalSupplier("Outro Fornecedor", "alpoim"), false);

  assert.equal(
    extractImageFileKey("https://srmoveisatacadao.com.br/imagem/Jamile.Azul.305%20NOVO%20.jpg"),
    "jamileazul305novojpg",
  );
  assert.equal(
    extractImageFileKey("https://alpoimdistribuidora.com.br/wp-content/uploads/sofa-roma-300x300.jpg"),
    "sofaromajpg",
  );
  assert.equal(extractImageFileKey("https://example.com/image.jpg"), "");
  assert.equal(extractImageFileKey("https://example.com/a.jpg"), "");

  assert.ok(extractReferenceTokens("Completa TROP 003015").includes("trop003015"));
  assert.ok(extractReferenceTokens("Completa TROP 003015").includes("003015"));
  assert.ok(extractReferenceTokens("alpoim-9169").includes("9169"));
});

test("parseAlpoimStoreProducts handles in-stock, out-of-stock, backorder, and metadata", () => {
  const parsed = parseAlpoimStoreProducts([
    {
      id: 133253,
      name: "Sofá Retrátil Reclinável 3,20 m Cinza 502 Versa",
      slug: "sofa-retratil-reclinavel-320-m-cinza-502-versa",
      sku: "9203",
      permalink: "https://alpoimdistribuidora.com.br/produto/sofa-retratil-reclinavel-320-m-cinza-502-versa/",
      is_in_stock: true,
      is_on_backorder: false,
      stock_availability: { class: "in-stock", text: "1 em estoque" },
      images: [{ src: "https://alpoimdistribuidora.com.br/wp-content/uploads/9203.jpg" }],
    },
    {
      id: 133254,
      name: "Sofá Verde Versa",
      slug: "sofa-verde-versa",
      sku: "9169",
      permalink: "https://alpoimdistribuidora.com.br/produto/sofa-verde-versa/",
      is_in_stock: false,
      is_on_backorder: false,
      stock_availability: { class: "out-of-stock", text: "Fora de estoque" },
      images: [],
    },
    {
      id: 133255,
      name: "Poltrona Sob Encomenda",
      slug: "poltrona-sob-encomenda",
      sku: "9500",
      is_in_stock: false,
      is_on_backorder: true,
      stock_availability: { class: "available-on-backorder", text: "Sob encomenda" },
    },
  ]);

  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].availability, "disponivel");
  assert.equal(parsed[0].sku, "9203");
  assert.equal(parsed[0].imageUrl, "https://alpoimdistribuidora.com.br/wp-content/uploads/9203.jpg");
  assert.equal(parsed[1].availability, "esgotado");
  assert.equal(parsed[1].rawStatusText, "Fora de estoque");
  assert.equal(parsed[2].availability, "unknown");
});

test("fetchAlpoimPublicCatalog paginates and merges outofstock pass with deduplication", async () => {
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes("stock_status=outofstock")) {
      if (!String(url).includes("page=1")) {
        return new Response("[]", { status: 200 });
      }
      return new Response(
        JSON.stringify([
          {
            id: 2,
            name: "Sofá B",
            sku: "200",
            is_in_stock: false,
            stock_availability: { class: "out-of-stock", text: "Fora de estoque" },
          },
          {
            id: 3,
            name: "Sofá C",
            sku: "300",
            is_in_stock: false,
            stock_availability: { class: "out-of-stock", text: "Fora de estoque" },
          },
        ]),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-wp-totalpages": "1",
          },
        },
      );
    }
    if (String(url).includes("page=1")) {
      return new Response(
        JSON.stringify([
          { id: 1, name: "Sofá A", sku: "100", is_in_stock: true },
          { id: 2, name: "Sofá B", sku: "200", is_in_stock: true },
        ]),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-wp-total": "2",
            "x-wp-totalpages": "1",
          },
        },
      );
    }
    return new Response("[]", { status: 200 });
  };

  const result = await fetchAlpoimPublicCatalog({ perPage: 2, fetchImpl: fakeFetch });
  assert.equal(result.pagesFetched, 1);
  assert.equal(result.totalHeader, 2);
  assert.equal(result.items.length, 3);
  const byId = new Map(result.items.map((item) => [item.externalId, item]));
  assert.equal(byId.get("1")?.availability, "disponivel");
  assert.equal(byId.get("2")?.availability, "esgotado");
  assert.equal(byId.get("3")?.availability, "esgotado");
  assert.equal(calls.length, 2);
});

test("classifyTropicalAvailabilityTexts and parseTropicalPayloadRecords handle multi-module payloads", () => {
  assert.equal(
    classifyTropicalAvailabilityTexts([
      "Aereo 0,80m Simples - DISPONÍVEL",
      "Balcao 1,20m - INDISPONÍVEL",
    ]),
    "disponivel",
  );
  assert.equal(
    classifyTropicalAvailabilityTexts([
      "Aereo 0,80m Simples - INDISPONÍVEL",
      "Balcao 1,20m - ESGOTADO",
    ]),
    "esgotado",
  );
  assert.equal(classifyTropicalAvailabilityTexts(["Medidas 100% MDF"]), "unknown");

  const records = parseTropicalPayloadRecords({
    rows: [
      {
        name: "COZINHA SELENE LINEA BRASIL",
        references: "Completa TROP 003015 | Aereo TROP 00140",
        availability: ["Aereo 0,80m - DISPONÍVEL", "Balcao 0,80m - INDISPONÍVEL"],
      },
      {
        name: "MESA RUBI",
        reference: "TROP 009911",
        status: "INDISPONÍVEL",
      },
    ],
  });
  assert.equal(records.length, 2);
  assert.equal(records[0].availability, "disponivel");
  assert.ok(records[0].references?.includes("TROP 003015"));
  assert.equal(records[1].availability, "esgotado");
  assert.equal(records[1].sku, "TROP 009911");
});

test("parseSrMoveisRecords walks nested payloads and classifies numeric/boolean/text stock", () => {
  const payload = {
    meta: { page: 1 },
    data: {
      produtos: [
        {
          codigo: "SR-10",
          nome: "Poltrona Jamile",
          imagem: "https://srmoveisatacadao.com.br/imagem/Jamile.Azul.305%20NOVO%20.jpg",
          estoque: 0,
        },
        {
          codigo: "SR-11",
          nome: "Aparador Adega New Odin",
          imagem: "https://srmoveisatacadao.com.br/imagem/NewOdinOffFreijo%20NOVO.jpg",
          estoque: 5,
        },
        {
          codigo: "SR-12",
          nome: "Mesa Florida",
          imagem: "https://srmoveisatacadao.com.br/imagem/Mesa-Florida.jpg",
          ativo: false,
        },
        {
          codigo: "SR-13",
          nome: "Camarim Áurea",
          imagem: "https://srmoveisatacadao.com.br/imagem/16527_1.jpg",
        },
      ],
    },
  };

  const items = parseSrMoveisRecords(payload);
  assert.equal(items.length, 4);
  const bySku = new Map(items.map((item) => [item.sku, item]));
  assert.equal(bySku.get("SR-10")?.availability, "esgotado");
  assert.equal(bySku.get("SR-11")?.availability, "disponivel");
  assert.equal(bySku.get("SR-12")?.availability, "esgotado");
  assert.equal(bySku.get("SR-13")?.availability, "unknown");
});

test("planSupplierStockSync applies A1 policy and matches by SKU, slug, URL, image, and name", () => {
  const storeProducts = [
    {
      id: "alpoim-9169",
      nome: "Sofá Verde Versa",
      slug: "alpoim-9169",
      sku: "9169",
      fornecedor: "Alpoim Distribuidora",
      status_estoque: "disponivel",
    },
    {
      id: "s-2",
      nome: "Poltrona Jamile",
      fornecedor: "SR Móveis Atacadão",
      url_imagem: "https://srmoveisatacadao.com.br/imagem/Jamile.Azul.305%20NOVO%20.jpg",
      status_estoque: "nao_verificado",
    },
    {
      id: "s-3",
      nome: "Cozinha Selene",
      slug: "cozinha-selene",
      sku: "TROP 003015",
      fornecedor: "Tropical Móveis",
      status_estoque: "esgotado",
    },
    {
      id: "s-4",
      nome: "Rack URL Teste",
      url_fornecedor: "https://alpoimdistribuidora.com.br/produto/rack-teste/",
      status_estoque: "disponivel",
    },
    {
      id: "s-5",
      nome: "Mesa Ausente Ativa",
      status_estoque: "disponivel",
    },
    {
      id: "s-6",
      nome: "Mesa Ausente Esgotada",
      status_estoque: "esgotado",
    },
  ];

  const remoteItems = [
    { externalId: "9169", sku: "9169", name: "Sofá Verde Versa", availability: "esgotado" },
    {
      name: "Poltrona Jamile Azul",
      imageUrl: "https://srmoveisatacadao.com.br/imagem/Jamile.Azul.305%20NOVO%20.jpg",
      availability: "unknown",
    },
    {
      name: "COZINHA SELENE LINEA BRASIL",
      references: ["TROP 003015"],
      availability: "disponivel",
    },
    {
      name: "Rack Teste Modelo X",
      url: "https://alpoimdistribuidora.com.br/produto/rack-teste",
      availability: "disponivel",
    },
  ];

  const plan = planSupplierStockSync({
    supplier: "Teste",
    storeProducts,
    remoteItems,
    safety: { maxDisappearedRatio: 0.6 },
  });

  assert.equal(plan.aborted, false);
  assert.equal(plan.matchedCount, 4);
  assert.deepEqual(plan.missingStoreIds.sort(), ["s-5", "s-6"]);
  const nextById = new Map(plan.updates.map((u) => [u.id, u.nextStatus]));
  assert.equal(nextById.get("alpoim-9169"), "esgotado");
  assert.equal(nextById.get("s-2"), "disponivel");
  assert.equal(nextById.get("s-3"), "disponivel");
  assert.equal(nextById.has("s-4"), false); // unchanged disponivel
  assert.equal(nextById.get("s-5"), "revisar");
  assert.equal(nextById.has("s-6"), false); // already esgotado stays esgotado
  assert.deepEqual(plan.counts, { toDisponivel: 2, toEsgotado: 1, toRevisar: 1, unchanged: 2 });
});

test("planSupplierStockSync triggers all 3 safety brakes cleanly with zero updates", () => {
  const manyProducts = Array.from({ length: 20 }, (_, i) => ({
    id: `p-${i}`,
    nome: `Produto Exclusivo ${i}`,
    sku: `SKU-${i}`,
    fornecedor: "Alpoim Distribuidora",
    status_estoque: "disponivel",
  }));

  // Brake 1: too few remote items
  const tooFew = planSupplierStockSync({
    supplier: "Alpoim Distribuidora",
    storeProducts: manyProducts,
    remoteItems: [{ sku: "SKU-0", name: "Produto Exclusivo 0", availability: "disponivel" }],
  });
  assert.equal(tooFew.aborted, true);
  assert.equal(tooFew.updates.length, 0);
  assert.match(tooFew.abortReason || "", /poucos itens/i);

  // Brake 2: match rate below 15%
  const lowMatch = planSupplierStockSync({
    supplier: "Alpoim Distribuidora",
    storeProducts: manyProducts,
    remoteItems: Array.from({ length: 15 }, (_, i) => ({
      sku: `OUTRO-${i}`,
      name: `Outro Item ${i}`,
      availability: "disponivel",
    })),
  });
  assert.equal(lowMatch.aborted, true);
  assert.equal(lowMatch.updates.length, 0);
  assert.match(lowMatch.abortReason || "", /correspond[êe]ncia/i);

  // Brake 3: disappeared ratio above 45% (10 matched = 50% missing > 45%)
  const highDisappear = planSupplierStockSync({
    supplier: "Alpoim Distribuidora",
    storeProducts: manyProducts,
    remoteItems: Array.from({ length: 10 }, (_, i) => ({
      sku: `SKU-${i}`,
      name: `Produto Exclusivo ${i}`,
      availability: "disponivel",
    })),
  });
  assert.equal(highDisappear.aborted, true);
  assert.equal(highDisappear.updates.length, 0);
  assert.match(highDisappear.abortReason || "", /sumiram/i);
});

test("parseSrMoveisRecords handles real uppercase API payload and relative imagem filenames", () => {
  const items = parseSrMoveisRecords([
    {
      AUTONUMERO: 4412,
      NOME: "Roupeiro Capelinha Plus 5P",
      REFERENCIA: "9509",
      COD_BARRA: "7891234567890",
      QTDE: 0,
      urlImagem: "12253_1.jpg",
    },
    {
      autonumero: 4413,
      nomeProduto: "Cozinha Condessa 5 Peças",
      referencia: "5000001",
      qtde: 4,
      url: "16516_1.jpg",
    },
  ]);

  assert.equal(items.length, 2);
  const bySku = new Map(items.map((item) => [item.sku, item]));
  assert.equal(bySku.get("9509")?.availability, "esgotado");
  assert.equal(bySku.get("9509")?.imageUrl, "https://srmoveisatacadao.com.br/imagem/12253_1.jpg");
  assert.ok(bySku.get("9509")?.references?.includes("7891234567890"));
  assert.equal(bySku.get("5000001")?.availability, "disponivel");
  assert.equal(bySku.get("5000001")?.imageUrl, "https://srmoveisatacadao.com.br/imagem/16516_1.jpg");
});

test("fetchAlpoimPublicCatalog preserves real is_in_stock status during outofstock pass", async () => {
  const fakeFetch = async (url) => {
    if (String(url).includes("stock_status=outofstock")) {
      return new Response(
        JSON.stringify([
          {
            id: 99,
            name: "Sofá Em Estoque",
            sku: "999",
            is_in_stock: true,
            stock_availability: { class: "in-stock", text: "2 em estoque" },
          },
          {
            id: 100,
            name: "Sofá Esgotado",
            sku: "1000",
            is_in_stock: false,
            stock_availability: { class: "out-of-stock", text: "Fora de estoque" },
          },
        ]),
        { status: 200, headers: { "x-wp-totalpages": "1" } },
      );
    }
    return new Response("[]", { status: 200 });
  };

  const result = await fetchAlpoimPublicCatalog({ perPage: 2, fetchImpl: fakeFetch });
  const byId = new Map(result.items.map((item) => [item.externalId, item]));
  assert.equal(byId.get("99")?.availability, "disponivel");
  assert.equal(byId.get("100")?.availability, "esgotado");
});

test("extractGlideRowId, extractOpaqueGlideTropicalRows, and escaped multiline SKU matching work accurately", () => {
  const url =
    "https://tropicalmoveis.glide.page/dl/da19fa/s/e04342/r/kqoRCqu.SBO-XPRKgNgfKA";
  assert.equal(extractGlideRowId(url), "kqoRCqu.SBO-XPRKgNgfKA");
  assert.ok(extractReferenceTokens("TROP 00257\\nTROP 00386").includes("00257"));
  assert.ok(extractReferenceTokens("TROP 00257\\nTROP 00386").includes("00386"));

  const opaquePayload = {
    tables: [
      {
        rows: [
          {
            $rowID: "kqoRCqu.SBO-XPRKgNgfKA",
            c1: "BALCÃO VOLLARE FIORELLO",
            c2: "TROP 00257",
            c3: "Balcão 1,20m - INDISPONÍVEL",
          },
          {
            c0: "nXvwrMwwTSmKKRaFq1gI9g",
            c1: "MESA RUBI",
            c2: "TROP 009911",
            c3: "Mesa - DISPONÍVEL",
          },
        ],
      },
    ],
  };
  const knownRowIds = new Set(["kqoRCqu.SBO-XPRKgNgfKA", "nXvwrMwwTSmKKRaFq1gI9g"]);
  const extracted = extractOpaqueGlideTropicalRows(opaquePayload, knownRowIds);
  assert.equal(extracted.length, 2);
  const byRow = new Map(extracted.map((item) => [item.externalId, item]));
  assert.equal(byRow.get("kqoRCqu.SBO-XPRKgNgfKA")?.availability, "esgotado");
  assert.equal(byRow.get("nXvwrMwwTSmKKRaFq1gI9g")?.availability, "disponivel");

  const plan = planSupplierStockSync({
    supplier: "Tropical Móveis",
    storeProducts: [
      {
        id: "trop-store-1",
        nome: "Balcão Vollare",
        url_fornecedor: url,
        sku: "TROP 00257\\nTROP 00386",
        status_estoque: "disponivel",
      },
    ],
    remoteItems: extracted,
  });
  assert.equal(plan.aborted, false);
  assert.equal(plan.matchedCount, 1);
  assert.equal(plan.updates[0]?.nextStatus, "esgotado");
  assert.match(plan.updates[0]?.reason || "", /ID Glide/);
});

test("parseSrMoveisRecords prioritizes saldo over QTDE, dedupes by AUTONUMERO first, prefers disponivel, and ignores placeholder SKUs", () => {
  const items = parseSrMoveisRecords([
    {
      AUTONUMERO: 10,
      NOME: "Sofá Teste",
      REFERENCIA: "100",
      saldo: 5,
      QTDE: 0,
      urlImagem: "shared.jpg",
    },
    {
      AUTONUMERO: 11,
      NOME: "Sofá Teste Variante",
      REFERENCIA: "100",
      saldo: 0,
      QTDE: 0,
      urlImagem: "shared.jpg",
    },
    {
      AUTONUMERO: 12,
      NOME: "Item Duplicado Esgotado",
      REFERENCIA: "0",
      QTDE: 0,
    },
    {
      AUTONUMERO: 12,
      NOME: "Item Duplicado Disponivel",
      REFERENCIA: "0000",
      QTDE: 3,
    },
  ]);

  assert.equal(items.length, 3);
  const byId = new Map(items.map((item) => [item.externalId, item]));
  assert.equal(byId.get("10")?.availability, "disponivel");
  assert.equal(byId.get("11")?.availability, "esgotado");
  assert.equal(byId.get("12")?.availability, "disponivel");
  assert.equal(byId.get("12")?.sku, undefined);
  assert.deepEqual(byId.get("12")?.references, ["12"]);
});


