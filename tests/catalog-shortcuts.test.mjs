import assert from "node:assert/strict";
import test from "node:test";
import {
  guidedShortcutsForCategory,
  isCatalogShortcutActive,
  toggleCatalogShortcutPatch,
} from "../src/lib/catalog-shortcuts.ts";
import { DEFAULT_CATALOG_FILTERS } from "../src/lib/catalog-url-state.ts";

const sampleSofas = [
  {
    nome: "Sofá Compacto 180",
    categoria: "Sofás",
    preco_novo: 1200,
    width_cm: 180,
    caracteristicas: ["Retrátil"],
    variacoes_preco: [],
  },
  {
    nome: "Sofá Grande 240",
    categoria: "Sofás",
    preco_novo: 2400,
    width_cm: 240,
    caracteristicas: ["Reclinável", "Com chaise"],
    variacoes_preco: [],
  },
];

test("returns only shortcuts that match at least one product in the category slice", () => {
  const shortcuts = guidedShortcutsForCategory("sofas", sampleSofas);
  const ids = shortcuts.map((s) => s.id);
  assert.ok(ids.includes("compacto-200"));
  assert.ok(ids.includes("retratil"));
  assert.ok(ids.includes("reclinavel"));
  assert.ok(ids.includes("com-chaise"));
  assert.ok(ids.includes("ate-1500"));
  assert.equal(guidedShortcutsForCategory("sofas", []).length, 0);
});

test("omits shortcuts with zero matching products", () => {
  const onlyExpensive = [
    {
      nome: "Sofá Luxo 260",
      categoria: "Sofás",
      preco_novo: 3200,
      width_cm: 260,
      caracteristicas: [],
      variacoes_preco: [],
    },
  ];
  const shortcuts = guidedShortcutsForCategory("sofas", onlyExpensive);
  assert.deepEqual(shortcuts, []);
});

test("activates and toggles shortcuts back to default filter values", () => {
  const shortcut = guidedShortcutsForCategory("sofas", sampleSofas).find(
    (s) => s.id === "compacto-200",
  );
  assert.ok(shortcut);
  assert.equal(isCatalogShortcutActive(shortcut, DEFAULT_CATALOG_FILTERS), false);

  const appliedPatch = toggleCatalogShortcutPatch(shortcut, DEFAULT_CATALOG_FILTERS);
  assert.deepEqual(appliedPatch, { widthMaxCm: "200" });

  const activeState = { ...DEFAULT_CATALOG_FILTERS, ...appliedPatch };
  assert.equal(isCatalogShortcutActive(shortcut, activeState), true);
  assert.deepEqual(toggleCatalogShortcutPatch(shortcut, activeState), { widthMaxCm: "" });
});

test("surfaces sofa feature shortcuts from product titles when caracteristicas is absent", () => {
  const supabaseShapedSofas = [
    {
      nome: "Sofá Retrátil e Reclinável Gold 230 cm",
      categoria: "Sofás",
      descricao: "Disponível em várias cores.",
      preco_novo: 2499,
      variacoes_preco: [],
    },
    {
      nome: "Sofá-cama 3 lugares Marrom Stilo Plus",
      categoria: "Sofás Cama",
      descricao: "Conforto para visitas.",
      preco_novo: 1699,
      variacoes_preco: [],
    },
    {
      nome: "Sofá Modular com Chaise",
      categoria: "Sofás",
      descricao: "Amplo espaço.",
      preco_novo: 2999,
      variacoes_preco: [],
    },
    {
      nome: "Sofá Fixo 2 lugares",
      categoria: "Sofás",
      descricao: "Também temos versão bicama na descrição.",
      preco_novo: 1799,
      variacoes_preco: [],
    },
  ];
  const ids = guidedShortcutsForCategory("sofas", supabaseShapedSofas).map((s) => s.id);
  assert.ok(ids.includes("retratil"));
  assert.ok(ids.includes("reclinavel"));
  assert.ok(ids.includes("sofa-cama"));
  assert.ok(ids.includes("com-chaise"));
  assert.ok(!ids.includes("compacto-200"));
  assert.ok(!ids.includes("ate-1500"));
});
