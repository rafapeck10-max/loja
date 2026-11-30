import test from "node:test";
import assert from "node:assert/strict";
import { isSafeBannerDestination } from "../src/lib/banner-drafts.ts";
import { DEFAULT_HOMEPAGE_BANNERS, resolvePublicBannerHref } from "../src/lib/homepage-banners.ts";
import { safeMobiLink } from "../src/lib/operational-config.ts";
import { buildSitemap } from "../src/lib/sitemap.ts";

test("preserves banner destinations directly without Black Friday rewriting", () => {
  assert.equal(
    resolvePublicBannerHref({
      image_url: DEFAULT_HOMEPAGE_BANNERS[0].image_url,
      title: "Sofá Genova retrátil e reclinável — 2,30 m",
      cta_href: "/produto/estofado-retratil-reclinavel-genova-230-2x90-molas-ensacadas-veludo-in-6750-6769-230",
    }),
    "/produto/estofado-retratil-reclinavel-genova-230-2x90-molas-ensacadas-veludo-in-6750-6769-230",
  );
  assert.equal(
    resolvePublicBannerHref({
      image_url: DEFAULT_HOMEPAGE_BANNERS[1].image_url,
      title: "Sofás retráteis em promoção",
      cta_href: "/categoria/sofas",
    }),
    "/categoria/sofas",
  );
});

test("excludes /black-friday from public banner destinations, operational links, and sitemap", () => {
  assert.equal(isSafeBannerDestination("/black-friday"), false);
  assert.equal(safeMobiLink("/black-friday"), false);
  assert.equal(safeMobiLink("https://www.mobimb.com.br/black-friday"), false);

  const xml = buildSitemap([{ slug: "sofa-teste", categoria: "Sofás" }]);
  assert.doesNotMatch(xml, /https:\/\/www\.mobimb\.com\.br\/black-friday</);
});
