import assert from "node:assert/strict";
import { test } from "node:test";
import {
  catalogSearchScore,
  cleanCatalogMeasurementText,
  getCatalogColors,
  getCatalogColorFilterValues,
  getCatalogDimensionLabel,
  getCatalogDimensions,
  getCatalogFeatures,
  getCatalogMaterials,
  getMatchedCatalogColorFilterValues,
  matchesCatalogColors,
  matchesCatalogDimensionLimits,
  matchesCatalogDimensions,
  matchesCatalogFeatures,
  matchesCatalogMaterials,
  matchesCatalogSearch,
} from "../src/lib/catalog-search.ts";

const sofa = {
  nome: "Estofado Living",
  categoria: "Sofás",
  descricao: "Revestimento: linho. Largura 2,10 m. Cor cinza claro.",
  medidas: null,
  cores: ["Cinza claro"],
  materiais: ["Linho"],
  width_cm: 210,
};

test("natural language search ignores connector words without hiding explicit fabric matches", () => {
  assert.equal(matchesCatalogSearch(sofa, "sofá em linho"), true);
  assert.equal(matchesCatalogSearch(sofa, "sofá de linho"), true);
});

test("search matches equivalent metric dimensions and ignores measurement labels", () => {
  assert.equal(matchesCatalogSearch(sofa, "sofá 210 cm"), true);
  assert.equal(matchesCatalogSearch(sofa, "sofá largura 2.10m"), true);
  assert.equal(matchesCatalogSearch(sofa, "sofá 2100 mm"), true);
  assert.equal(matchesCatalogDimensions(sofa, "210 cm"), true);
  assert.equal(matchesCatalogDimensions(sofa, "2,20 m"), false);
});

test("field words direct searches to explicit material, color, and size data", () => {
  assert.equal(matchesCatalogSearch(sofa, "tecido linho"), true);
  assert.equal(matchesCatalogSearch(sofa, "cor cinza"), true);
  assert.equal(matchesCatalogSearch(sofa, "medida 210 cm"), true);
});

test("search includes explicit product variation names", () => {
  const product = {
    ...sofa,
    descricao: "Sofá retrátil com chaise.",
    variacoes_preco: [{ name: "Revestimento linho bege", sale_price: 1000 }],
  };
  assert.equal(matchesCatalogSearch(product, "sofá em linho"), true);
  assert.equal(matchesCatalogSearch(product, "sofá bege"), true);
});

test("relevance ranks explicit title matches ahead of description-only matches", () => {
  const titleMatch = { ...sofa, nome: "Sofá de Linho 2,10 m", descricao: "Cor bege." };
  const descriptionMatch = { ...sofa, nome: "Estofado Living", descricao: "Sofá em linho 2,10 m." };
  assert.ok(
    catalogSearchScore(titleMatch, "sofá em linho") >
      catalogSearchScore(descriptionMatch, "sofá em linho"),
  );
});

test("filters use confirmed structured fields, not descriptions", () => {
  assert.deepEqual(getCatalogMaterials(sofa), ["Linho"]);
  assert.deepEqual(getCatalogColors(sofa), ["Cinza claro"]);
  assert.deepEqual(getCatalogColorFilterValues(sofa), ["Cinza claro", "Cinza"]);
  assert.deepEqual(
    getCatalogColors({
      nome: "Sofá retrátil",
      categoria: "Sofás",
      descricao: "Revestimento em linho.",
      medidas: null,
      cores: ["Gelo"],
    }),
    ["Gelo"],
  );
  assert.deepEqual(
    getCatalogFeatures({
      ...sofa,
      descricao: "Sofá retrátil e reclinável com baú.",
      caracteristicas: ["Retrátil", "Reclinável", "Com baú"],
    }),
    ["Retrátil", "Reclinável", "Com baú"],
  );
  const featureProduct = {
    ...sofa,
    descricao: "Sofá retrátil e reclinável com baú.",
    caracteristicas: ["Retrátil", "Reclinável", "Com baú"],
  };
  assert.equal(matchesCatalogMaterials(sofa, "Linho"), true);
  assert.equal(matchesCatalogColors(sofa, "Cinza"), true);
  assert.equal(matchesCatalogFeatures(featureProduct, "Com baú"), true);
  assert.equal(getCatalogDimensionLabel(sofa), "Largura: 210 cm");
  assert.equal(
    getCatalogDimensionLabel({ ...sofa, width_cm: null, descricao: "Sem dimensões informadas." }),
    "",
  );
});

test("unstructured marketing text does not become a confirmed filter attribute", () => {
  const product = {
    nome: "Sofá Linho Azul 2m",
    categoria: "Sofás",
    descricao: "Linho, azul, retrátil. Largura 200 cm.",
    cores: [],
    medidas: null,
  };
  assert.deepEqual(getCatalogMaterials(product), []);
  assert.deepEqual(getCatalogColors(product), []);
  assert.deepEqual(getCatalogFeatures(product), []);
  assert.equal(matchesCatalogDimensions(product, "200 cm"), false);
  assert.equal(matchesCatalogSearch(product, "tecido linho"), false);
});

test("reads three-decimal meters cleanly and strips trailing valueless peso labels", () => {
  assert.equal(
    getCatalogDimensionLabel({
      nome: "Sofá Retrátil",
      categoria: "Sofás",
      descricao: "Largura: 1,697 m. Profundidade: 0,865 m.",
      medidas: null,
    }),
    "Largura: 1,697 m · Profundidade: 0,865 m",
  );
  assert.equal(
    getCatalogDimensionLabel({
      nome: "Sofá Retrátil",
      categoria: "Sofás",
      medidas: "Peso",
      descricao: "",
    }),
    "",
  );
  assert.equal(
    getCatalogDimensionLabel({
      nome: "Sofá Retrátil",
      categoria: "Sofás",
      medidas: "Largura: 2,050 m; Peso",
    }),
    "Largura: 2,050 m",
  );
});

test("cleans noisy scraper color values and excludes title-conflicting multi-color SKUs", () => {
  assert.deepEqual(
    getCatalogColors({
      nome: "Guarda-roupa Casal",
      categoria: "Roupeiros",
      cores: ["available", "Casal", "Cinamomo / Off-white", "SKU-9999"],
    }),
    ["Off-white", "Cinamomo"],
  );
  const torontoAzul = {
    nome: "Sofá Retrátil Toronto Azul",
    categoria: "Sofás",
    cores: ["Bege", "Azul"],
    variacoes_preco: [],
  };
  assert.equal(matchesCatalogColors(torontoAzul, "Bege"), false);
  assert.equal(matchesCatalogColors(torontoAzul, "Azul"), true);
});

test("cleans pasted product copy out of medidas while preserving multi-piece dimensions", () => {
  assert.equal(
    cleanCatalogMeasurementText(
      "Larg:1,80m Alt: 0,50m Prof: 0,45m\\n\\n100% MDF Tampo e base de 25mm com bordas chanfradas",
    ),
    "Larg:1,80m Alt: 0,50m Prof: 0,45m",
  );
  assert.equal(
    cleanCatalogMeasurementText(
      "Mesa\nLarg: 0,90m\nAlt: 0,78m\nProf: 0,90m\n\nCadeira\nLarg: 36,6cm\nAlt: 88,5cm\nProf: 43,5cm",
    ),
    "Mesa\nLarg: 0,90m\nAlt: 0,78m\nProf: 0,90m\n\nCadeira\nLarg: 36,6cm\nAlt: 88,5cm\nProf: 43,5cm",
  );
  assert.equal(cleanCatalogMeasurementText("Suporta até 100kg\nProduto entregue montado"), "");
});

test("abbreviated measurements in medidas enter numeric dimension filters without reading descricao", () => {
  const bancada = {
    nome: "Bancada Nevada",
    categoria: "Painéis e Racks",
    medidas: "Larg:1,80m Alt: 0,50m Prof: 0,45m",
    descricao: "Largura 9,99m na descrição.",
  };
  assert.deepEqual(getCatalogDimensions(bancada), {
    widthCm: 180,
    heightCm: 50,
    depthClosedCm: 45,
  });
  assert.equal(matchesCatalogDimensionLimits(bancada, { widthCm: 190, depthClosedCm: 50 }), true);
  assert.equal(matchesCatalogDimensionLimits(bancada, { widthCm: 150 }), false);
  const onlyInDesc = {
    nome: "Roupeiro Capelinha",
    categoria: "Roupeiros",
    medidas: null,
    descricao: "Medidas: Alt 2,16m Larg 1,65m Prof 0,42m",
  };
  assert.deepEqual(getCatalogDimensions(onlyInDesc), {});
  assert.equal(getCatalogDimensionLabel(onlyInDesc), "Altura: 2,16 m · Largura: 1,65 m");
});

test("matched color facets stay consistent with matchesCatalogColors and reject fabric tokens", () => {
  const torontoAzul = {
    nome: "Sofá Retrátil Toronto Azul",
    categoria: "Sofás",
    cores: ["Bege", "Azul"],
    variacoes_preco: [],
  };
  assert.deepEqual(getMatchedCatalogColorFilterValues(torontoAzul), ["Azul"]);
  assert.equal(matchesCatalogColors(torontoAzul, "Bege"), false);
  assert.equal(matchesCatalogColors(torontoAzul, "Azul"), true);

  assert.deepEqual(
    getCatalogColors({
      nome: "Sofá Modular",
      categoria: "Sofás",
      cores: ["Corino Durango", "Veludo Bombom", "Camurça", "Veludo Azul"],
    }),
    ["Azul"],
  );
});

test("normalizes 180 m typos to cm, deduplicates repeated segments, and indexes sofa widthCm", () => {
  assert.equal(
    cleanCatalogMeasurementText(
      "Altura: 90 m · Largura: 180 m · Profundidade Aberto: 120 m · Largura: 180 m",
    ),
    "Altura: 90 cm · Largura: 180 cm · Profundidade Aberto: 120 cm",
  );
  const stilo = {
    nome: "Sofá Cama Stilo Plus",
    categoria: "Sofás Cama",
    medidas: "Largura: 180 m · Profundidade aberta: 120 m",
    descricao: "",
  };
  assert.deepEqual(getCatalogDimensions(stilo), {
    widthCm: 180,
    depthOpenCm: 120,
  });
});

test("extracts features from product.nome without reading descricao and strips negated phrases", () => {
  assert.deepEqual(
    getCatalogFeatures({
      nome: "Sofá Retrátil e Reclinável Gold 230 cm",
      categoria: "Sofás",
      descricao: "Com chaise opcional.",
    }),
    ["Retrátil", "Reclinável"],
  );
  assert.deepEqual(
    getCatalogFeatures({
      nome: "Sofá-cama 3 lugares Marrom Stilo Plus com chaise",
      categoria: "Sofás Cama",
      descricao: "Revestimento macio.",
    }),
    ["Sofá-cama", "Com chaise"],
  );
  assert.deepEqual(
    getCatalogFeatures({
      nome: "Roupeiro Athenas 3 portas (2 ripadas e 1 espelhada) com 4 gavetas",
      categoria: "Roupeiros",
      descricao: "Portas de correr.",
    }),
    ["Com espelho", "Com gavetas"],
  );
  assert.deepEqual(
    getCatalogFeatures({
      nome: "Guarda-roupa 6 portas sem espelho",
      categoria: "Roupeiros",
      descricao: "Com espelho amplo na descrição.",
    }),
    [],
  );
  assert.deepEqual(
    getCatalogFeatures({
      nome: "Cama Box Casal sem baú",
      categoria: "Cama Box",
      descricao: "Opção com baú disponível.",
    }),
    ["Cama box"],
  );
});
