import { test } from "node:test";
import assert from "node:assert/strict";
import { readGalleryJsonl, planGalleryRow, galleryArrayFilter } from "../src/lib/admin-gallery-batch.ts";
const id = "22222222-2222-2222-2222-222222222222";
const base = "https://catalog.example.com/cover.jpg";
const extra = "https://catalog.example.com/open.jpg";
const orig = "https://catalog.example.com/detail.jpg";
const source = { id, sku: "A.12", slug: "roup-x-branco", nome: "Roupeiro X Branco", url_imagem: base, imagens: [base, orig] };
const line = (urls) => JSON.stringify({ id, sku: source.sku, slug: source.slug, urls });
test("counts distinct photos, preserves input, and only appends genuinely new URLs", () => {
  const [row] = readGalleryJsonl(line([base, orig, extra, extra + "#dup"]));
  const m = planGalleryRow(row, source);
  assert.deepEqual(m.added, [extra]);
  assert.equal(m.before, 2);
  assert.equal(m.after, 3);
  assert.deepEqual(source.imagens, [base, orig]);
  assert.equal(planGalleryRow(row, { ...source, imagens: [...source.imagens, extra] }).status, "unchanged");
});
test("blocks wrong product identity and missing cover", () => {
  const [row] = readGalleryJsonl(line([extra]));
  for (const other of [{ sku: "A.13" }, { slug: "roup-x-cinamomo" }, { id: id.replace(/^2/, "3") }])
    assert.equal(planGalleryRow(row, { ...source, ...other }).status, "mismatch");
  assert.equal(planGalleryRow(row, { ...source, url_imagem: null }).status, "no-cover");
});
test("rejects repeated product IDs, bad batch sizes and non-public hyperlinks", () => {
  assert.throws(() => readGalleryJsonl(line([extra]) + "\n" + line([orig])));
  for (const url of ["javascript:alert(1)", "http://example.com/img.jpg", "https://127.0.0.1/img.jpg", "https://u:p@example.com/a", "https://a.local/a"])
    assert.throws(() => readGalleryJsonl(line([url])));
  assert.throws(() => readGalleryJsonl(""));
});
test("encodes a comparison against the old gallery as an exact array", () => {
  assert.equal(galleryArrayFilter([]), "{}");
  assert.equal(galleryArrayFilter(['https://a.example/a?x=1,2', 'a"b']), '{"https://a.example/a?x=1,2","a\\"b"}');
});
