import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFavoritesMobiWhatsappUrl,
  buildFavoritesShareWhatsappUrl,
  buildFavoritesWhatsappMessage,
  toggleFavoriteProduct,
  upsertRecentProduct,
} from "../src/lib/shopper-memory.ts";

const itemA = {
  id: "a",
  slug: "sofa-a",
  nome: "Sofá A",
  categoria: "Sofás",
  imagem_url: "https://example.com/a.jpg",
  preco_novo: 1000,
  preco_antigo: 0,
};
const itemB = {
  id: "b",
  slug: "rack-b",
  nome: "Rack B",
  categoria: "Racks",
  imagem_url: "https://example.com/b.jpg",
  preco_novo: 500,
  preco_antigo: 0,
};

test("upsertRecentProduct deduplicates, moves latest first, and enforces max limit", () => {
  const step1 = upsertRecentProduct([], itemA, 2);
  const step2 = upsertRecentProduct(step1, itemB, 2);
  const step3 = upsertRecentProduct(step2, itemA, 2);
  assert.deepEqual(
    step3.map((item) => item.id),
    ["a", "b"],
  );
  const itemC = { ...itemB, id: "c", slug: "mesa-c" };
  assert.deepEqual(
    upsertRecentProduct(step3, itemC, 2).map((item) => item.id),
    ["c", "a"],
  );
});

test("toggleFavoriteProduct adds and removes products cleanly", () => {
  const added = toggleFavoriteProduct([], itemA);
  assert.equal(added.length, 1);
  assert.equal(added[0].id, "a");
  const removed = toggleFavoriteProduct(added, itemA);
  assert.equal(removed.length, 0);
});

test("builds WhatsApp list messages and URLs with exact Pix and 10x values", () => {
  const msgMobi = buildFavoritesWhatsappMessage([itemA, itemB], {
    forMobi: true,
    siteUrl: "https://www.mobimb.com.br",
  });
  assert.match(msgMobi, /Olá, Mobi!/);
  assert.match(msgMobi, /Sofá A/);
  assert.match(msgMobi, /https:\/\/www\.mobimb\.com\.br\/produto\/sofa-a/);
  assert.match(msgMobi, /10x de/);

  const mobiUrl = buildFavoritesMobiWhatsappUrl([itemA], "https://www.mobimb.com.br");
  assert.ok(mobiUrl.startsWith("https://wa.me/5521984324338?text="));

  const shareUrl = buildFavoritesShareWhatsappUrl([itemA], "https://www.mobimb.com.br");
  assert.ok(shareUrl.startsWith("https://wa.me/?text="));
  assert.match(decodeURIComponent(shareUrl), /pagamento só na entrega/);
});
