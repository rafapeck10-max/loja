import {
  classifyTropicalAvailabilityTexts,
  parseTropicalPayloadRecords,
} from "../../../src/lib/stock-sync-engine.ts";

const TROPICAL_CATALOG_URL = "https://tropicalmoveis.glide.page/dl/da19fa";
const MAX_DETAIL_URLS = 150;
const DETAIL_CONCURRENCY = 3;
const DETAIL_TIMEOUT_MS = 12_000;

async function extractShadowTextLines(page) {
  return page.evaluate(() => {
    const collected = [];
    const walk = (root) => {
      if (!root) return;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const txt = (node.nodeValue || "").trim();
        if (txt) collected.push(txt);
      }
      const elements = root.querySelectorAll ? root.querySelectorAll("*") : [];
      for (const el of elements) {
        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };
    walk(document.body);
    return collected;
  });
}

function collectTropicalDetailUrls(storeProducts = [], scrapedProducts = []) {
  const byProduct = new Map();
  const add = (url, fallbackName, sku) => {
    const clean = String(url || "").trim();
    if (!clean || !clean.includes("tropicalmoveis.glide.page")) return;
    if (clean === TROPICAL_CATALOG_URL) return;
    if (!byProduct.has(clean)) {
      byProduct.set(clean, { url: clean, name: fallbackName || "", sku: sku || "" });
    }
  };

  for (const row of scrapedProducts) {
    if (String(row.supplier || "").toLowerCase().includes("tropical")) {
      add(row.source_url, "", "");
    }
  }
  for (const product of storeProducts) {
    add(product.url_fornecedor || product.fonte_preco, product.nome, product.sku);
  }
  return [...byProduct.values()].slice(0, MAX_DETAIL_URLS);
}

export async function crawlTropical(storeProducts = [], scrapedProducts = []) {
  let playwright;
  try {
    playwright = await import("playwright");
  } catch {
    return {
      skipped: true,
      reason: "Playwright não está instalado neste ambiente (esperado apenas no GitHub Actions).",
      items: [],
    };
  }

  const browser = await playwright.chromium.launch({ headless: true });
  const capturedPayloads = [];
  const itemsByKey = new Map();

  const registerItem = (item) => {
    const key = item.sku
      ? `sku:${String(item.sku).toLowerCase().replace(/[^a-z0-9]/g, "")}`
      : item.url
        ? `url:${item.url}`
        : `name:${String(item.name).toLowerCase()}`;
    const existing = itemsByKey.get(key);
    if (!existing) {
      itemsByKey.set(key, item);
    } else if (existing.availability === "unknown" && item.availability !== "unknown") {
      itemsByKey.set(key, { ...existing, ...item });
    }
  };

  try {
    const context = await browser.newContext({
      locale: "pt-BR",
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();

    // Layer 1: Intercept Glide data payloads
    page.on("response", async (response) => {
      try {
        const url = response.url();
        if (!/glide\.page|glideapps|googleapis|firestore/i.test(url)) return;
        const contentType = response.headers()["content-type"] || "";
        if (!contentType.includes("json") && !contentType.includes("text")) return;
        const bodyText = await response.text();
        if (!/TROP\s*\d+|DISPON[IÍ]VEL|INDISPON[IÍ]VEL/i.test(bodyText)) return;
        if (contentType.includes("json")) {
          capturedPayloads.push(JSON.parse(bodyText));
        }
      } catch {
        // Ignore unreadable or non-JSON responses
      }
    });

    await page.goto(TROPICAL_CATALOG_URL, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForTimeout(8000);

    // Trigger lazy loading on the main list
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, 1200).catch(() => {});
      await page.waitForTimeout(800);
    }

    for (const payload of capturedPayloads) {
      for (const item of parseTropicalPayloadRecords(payload)) {
        registerItem(item);
      }
    }

    // Layer 2: Visit known Tropical product detail URLs (Shadow DOM aware)
    const detailTargets = collectTropicalDetailUrls(storeProducts, scrapedProducts);
    if (detailTargets.length > 0) {
      let cursor = 0;
      const workerCount = Math.min(DETAIL_CONCURRENCY, detailTargets.length);
      const workers = Array.from({ length: workerCount }, async () => {
        const detailPage = await context.newPage();
        try {
          while (cursor < detailTargets.length) {
            const target = detailTargets[cursor++];
            try {
              await detailPage.goto(target.url, {
                waitUntil: "domcontentloaded",
                timeout: DETAIL_TIMEOUT_MS,
              });
              await detailPage.waitForTimeout(3500);
              const lines = await extractShadowTextLines(detailPage);
              if (!lines.length) continue;

              const joined = lines.join(" \n ");
              const refMatches = joined.match(/\bTROP\s*[-_:]?\s*\d{3,}\b/gi) || [];
              const availability = classifyTropicalAvailabilityTexts(lines);
              if (refMatches.length > 0 || availability !== "unknown") {
                const candidateTitle =
                  target.name ||
                  lines.find((line) => line.length >= 6 && line.length <= 100 && line === line.toUpperCase()) ||
                  "";
                if (candidateTitle) {
                  registerItem({
                    sku: target.sku || refMatches[0] || undefined,
                    references: [...new Set([target.sku, ...refMatches].filter(Boolean))],
                    name: candidateTitle,
                    url: target.url,
                    availability,
                    rawStatusText: lines
                      .filter((l) => /DISPON[IÍ]VEL|INDISPON[IÍ]VEL|ESGOTAD/i.test(l))
                      .slice(0, 4)
                      .join(" | ")
                      .slice(0, 220),
                  });
                }
              }
            } catch {
              // Skip individual timed-out detail page
            }
          }
        } finally {
          await detailPage.close().catch(() => {});
        }
      });
      await Promise.all(workers);
    }

    await context.close().catch(() => {});
    return {
      items: [...itemsByKey.values()],
      meta: {
        payloadsCaptured: capturedPayloads.length,
        detailUrlsProbed: detailTargets.length,
      },
    };
  } finally {
    await browser.close().catch(() => {});
  }
}
