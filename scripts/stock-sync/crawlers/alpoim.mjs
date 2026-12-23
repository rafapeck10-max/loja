import { classifySupplierPageResponse, isAllowedSupplierCheckUrl } from "../../../src/lib/stock-monitor.ts";
import { fetchAlpoimPublicCatalog } from "../../../src/lib/stock-sync-engine.ts";

const MISSING_CHECK_LIMIT = 30;
const MISSING_CHECK_CONCURRENCY = 4;
const MISSING_CHECK_TIMEOUT_MS = 7000;

async function checkMissingProductUrl(url) {
  if (!isAllowedSupplierCheckUrl(url)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MISSING_CHECK_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; MobiStockSync/1.0)",
        accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        "accept-language": "pt-BR,pt;q=0.9",
      },
    });
    const finalUrl = res.url || url;
    if (finalUrl && !isAllowedSupplierCheckUrl(finalUrl)) return null;
    const html = (await res.text()).slice(0, 200_000);
    return classifySupplierPageResponse({ url, finalUrl, httpStatus: res.status, html });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function crawlAlpoim(storeProducts = []) {
  const { items, pagesFetched, totalHeader } = await fetchAlpoimPublicCatalog({
    maxPages: 30,
    perPage: 100,
    timeoutMs: 12_000,
  });

  // Collect URL keys already seen in Store API so we only probe up to 30 missing URLs.
  const knownUrls = new Set(
    items
      .map((item) => {
        try {
          const parsed = new URL(item.url || "");
          return `${parsed.hostname.toLowerCase()}${parsed.pathname.replace(/\/+$/, "").toLowerCase()}`;
        } catch {
          return "";
        }
      })
      .filter(Boolean),
  );

  const candidates = storeProducts
    .map((p) => ({
      product: p,
      url: String(p.url_fornecedor || p.fonte_preco || "").trim(),
    }))
    .filter(({ url }) => {
      if (!url) return false;
      try {
        const parsed = new URL(url);
        const key = `${parsed.hostname.toLowerCase()}${parsed.pathname.replace(/\/+$/, "").toLowerCase()}`;
        return !knownUrls.has(key);
      } catch {
        return false;
      }
    })
    .slice(0, MISSING_CHECK_LIMIT);

  let extraConfirmedOut = 0;
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(MISSING_CHECK_CONCURRENCY, candidates.length) },
    async () => {
      while (cursor < candidates.length) {
        const current = candidates[cursor++];
        const classified = await checkMissingProductUrl(current.url);
        if (classified?.outcome === "esgotado") {
          extraConfirmedOut++;
          items.push({
            sku: current.product.sku || undefined,
            references: [current.product.sku, current.product.slug].filter(Boolean),
            name: current.product.nome,
            url: current.url,
            availability: "esgotado",
            rawStatusText: classified.reason,
          });
        }
      }
    },
  );
  await Promise.all(workers);

  return {
    items,
    meta: {
      pagesFetched,
      totalHeader,
      extraConfirmedOut,
    },
  };
}
