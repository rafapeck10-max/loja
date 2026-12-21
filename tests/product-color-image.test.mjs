import assert from "node:assert/strict";
import test from "node:test";
import { findColorImageIndex } from "../src/lib/product-color-image.ts";

test("matches single-word and multi-word colors against gallery image filenames", () => {
  const images = [
    "https://example.com/produtos/Roupeiro-Athenas-3P-Off-White.jpg",
    "https://example.com/produtos/Roupeiro-Athenas-3P-Peroba.jpg",
    "https://example.com/produtos/Roupeiro-Athenas-3P-Interno.jpg",
  ];
  assert.equal(findColorImageIndex(images, "Peroba"), 1);
  assert.equal(findColorImageIndex(images, "Off-white"), 0);
  assert.equal(findColorImageIndex(images, "Off White"), 0);
});

test("returns -1 when no gallery image filename matches the selected color", () => {
  const images = [
    "https://example.com/produtos/sofa-1.jpg",
    "https://example.com/produtos/sofa-2.jpg",
  ];
  assert.equal(findColorImageIndex(images, "Azul"), -1);
  assert.equal(findColorImageIndex(images, null), -1);
  assert.equal(findColorImageIndex([], "Peroba"), -1);
});

test("decodes URL-encoded filenames and matches normalized accents", () => {
  const images = [
    "https://example.com/fotos/cama%20freij%C3%B3%20lateral.webp",
    "https://example.com/fotos/cama%20cinamomo.webp",
  ];
  assert.equal(findColorImageIndex(images, "Freijó"), 0);
  assert.equal(findColorImageIndex(images, "Cinamomo"), 1);
});
