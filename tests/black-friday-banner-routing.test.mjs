import test from "node:test";
import assert from "node:assert/strict";
import { isSafeBannerDestination } from "../src/lib/banner-drafts.ts";
import {
  approvedBannerArtwork,
  DEFAULT_HOMEPAGE_BANNERS,
  resolvePublicBannerHref,
} from "../src/lib/homepage-banners.ts";
import { safeMobiLink } from "../src/lib/operational-config.ts";
import { buildSitemap } from "../src/lib/sitemap.ts";

test("preserves banner destinations directly and pairs Natal desktop/mobile artwork", () => {
  assert.equal(DEFAULT_HOMEPAGE_BANNERS[0].cta_href, "/produto/alpoim-7334");
  assert.equal(
    approvedBannerArtwork(DEFAULT_HOMEPAGE_BANNERS[0].image_url)?.mobile,
    "https://www.mobimb.com.br/banners/mobi-20261130-natal-mobile.webp",
  );
  assert.equal(
    resolvePublicBannerHref({
      image_url: DEFAULT_HOMEPAGE_BANNERS[0].image_url,
      title: "Natal Mobi — Conforto para receber bem",
      cta_href: "/produto/alpoim-7334",
    }),
    "/produto/alpoim-7334",
  );
  assert.equal(
    resolvePublicBannerHref({
      image_url: DEFAULT_HOMEPAGE_BANNERS[1].image_url,
      title: "Sofá Genova retrátil e reclinável — 2,30 m",
      cta_href:
        "/produto/estofado-retratil-reclinavel-genova-230-2x90-molas-ensacadas-veludo-in-6750-6769-230",
    }),
    "/produto/estofado-retratil-reclinavel-genova-230-2x90-molas-ensacadas-veludo-in-6750-6769-230",
  );
});

test("excludes /black-friday from public banner destinations, operational links, and sitemap", () => {
  assert.equal(isSafeBannerDestination("/black-friday"), false);
  assert.equal(safeMobiLink("/black-friday"), false);
  assert.equal(safeMobiLink("https://www.mobimb.com.br/black-friday"), false);

  const xml = buildSitemap([{ slug: "sofa-teste", categoria: "Sofás" }]);
  assert.doesNotMatch(xml, /https:\/\/www\.mobimb\.com\.br\/black-friday</);
});
