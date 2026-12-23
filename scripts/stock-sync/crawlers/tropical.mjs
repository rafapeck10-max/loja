import {
  classifyTropicalAvailabilityTexts,
  extractGlideRowId,
  extractOpaqueGlideTropicalRows,
  extractReferenceTokens,
  parseTropicalPayloadRecords,
} from "../../../src/lib/stock-sync-engine.ts";

const TROPICAL_CATALOG_URL = "https://tropicalmoveis.glide.page/dl/da19fa";
const MAX_DETAIL_URLS = 200;
const DETAIL_CONCURRENCY = 3;
const DETAIL_BUDGET_MS = 180_000;
const MAX_NET_BODY_BYTES = 15 * 1024 * 1024;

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

function collectTropicalDetailTargets(storeProducts = [], scrapedProducts = []) {
  const byRowOrUrl = new Map();
  const add = (url, fallbackName, sku) => {
    const clean = String(url || "").trim();
    if (!clean || !clean.includes("tropicalmoveis.glide.page")) return;
    if (clean === TROPICAL_CATALOG_URL) return;
    const rowId = extractGlideRowId(clean);
    const key = rowId ? `row:${rowId}` : `url:${clean}`;
    const existing = byRowOrUrl.get(key);
    if (!existing) {
      byRowOrUrl.set(key, { url: clean, rowId, name: fallbackName || "", sku: sku || "" });
    } else if (!existing.name && fallbackName) {
      byRowOrUrl.set(key, {
        ...existing,
        name: fallbackName,
        sku: existing.sku || sku || "",
      });
    }
  };

  for (const product of storeProducts) {
    add(product.url_fornecedor || product.fonte_preco, product.nome, product.sku);
  }
  for (const row of scrapedProducts) {
    if (String(row.supplier || "").toLowerCase().includes("tropical")) {
      add(row.source_url, "", "");
    }
  }
  return [...byRowOrUrl.values()];
}

function sanitizeUrlLabel(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.hostname}${parsed.pathname}`.slice(0, 100);
  } catch {
    return "unknown";
  }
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

  const allTargets = collectTropicalDetailTargets(storeProducts, scrapedProducts);
  const knownRowIds = new Set(allTargets.map((t) => t.rowId).filter(Boolean));
  const browser = await playwright.chromium.launch({ headless: true });
  const itemsByKey = new Map();
  const seenResponseSamples = [];
  let netResponses = 0;
  let matchedNet = 0;

  const registerItem = (item) => {
    const rowId = extractGlideRowId(item.url) || item.externalId || "";
    const key = rowId
      ? `row:${rowId}`
      : item.sku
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

  const inspectNetworkText = (bodyText) => {
    let added = 0;
    const before = itemsByKey.size;

    const tryParseJson = (txt) => {
      try {
        const parsed = JSON.parse(txt);
        for (const item of parseTropicalPayloadRecords(parsed)) registerItem(item);
        for (const item of extractOpaqueGlideTropicalRows(parsed, knownRowIds)) registerItem(item);
        return true;
      } catch {
        return false;
      }
    };

    if (!tryParseJson(bodyText)) {
      // Handle NDJSON / streaming text lines
      const lines = bodyText.split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || (!trimmed.startsWith("{") && !trimmed.startsWith("["))) continue;
        tryParseJson(trimmed);
      }
    }

    // Fallback: scan raw chunks for known row IDs / TROP references
    if (itemsByKey.size === before && /TROP\s*[-_:]?\s*\d{3,}/i.test(bodyText)) {
      const refRegex = /\bTROP\s*[-_:]?\s*\d{3,}\b/gi;
      let match;
      let scanned = 0;
      while ((match = refRegex.exec(bodyText)) !== null && scanned < 600) {
        scanned++;
        const start = Math.max(0, match.index - 220);
        const end = Math.min(bodyText.length, match.index + 260);
        const snippet = bodyText.slice(start, end);
        const avail = classifyTropicalAvailabilityTexts([snippet]);
        if (avail !== "unknown") {
          registerItem({
            sku: match[0],
            references: [match[0]],
            name: match[0],
            availability: avail,
            rawStatusText: avail,
          });
        }
      }
    }

    added = itemsByKey.size - before;
    return added;
  };

  try {
    const context = await browser.newContext({
      locale: "pt-BR",
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();

    let antiBotDetected = false;

    // Layer 1: Intercept all Glide/Firebase/API responses
    page.on("response", async (response) => {
      try {
        const url = response.url();
        if (/\/cdn-cgi\/(?:challenge-platform|bm\/)/i.test(url)) {
          antiBotDetected = true;
          return;
        }
        if (
          !/glide\.page|glideapps|googleapis|firestore|cloudfunctions|firebaseio|appspot/i.test(url)
        ) {
          return;
        }
        netResponses++;
        if (seenResponseSamples.length < 15) {
          seenResponseSamples.push(sanitizeUrlLabel(url));
        }
        const contentType = (response.headers()["content-type"] || "").toLowerCase();
        if (
          contentType &&
          !contentType.includes("json") &&
          !contentType.includes("text") &&
          !contentType.includes("javascript")
        ) {
          return;
        }
        const contentLen = Number(response.headers()["content-length"] || "0");
        if (contentLen > MAX_NET_BODY_BYTES) return;
        const bodyText = await response.text();
        if (bodyText.length > MAX_NET_BODY_BYTES) return;
        if (!/TROP\s*[-_:]?\s*\d{3,}|DISPON[IÍ]VEL|INDISPON[IÍ]VEL/i.test(bodyText)) {
          let hasKnownRow = false;
          for (const rowId of knownRowIds) {
            if (rowId.length >= 10 && bodyText.includes(rowId)) {
              hasKnownRow = true;
              break;
            }
          }
          if (!hasKnownRow) return;
        }
        matchedNet++;
        inspectNetworkText(bodyText);
      } catch {
        // Ignore unreadable or aborted responses
      }
    });

    await page.goto(TROPICAL_CATALOG_URL, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page
      .waitForFunction(() => (document.body?.innerText || "").trim().length > 80, {
        timeout: 6000,
      })
      .catch(() => {});

    const challengeTextHit = await page
      .evaluate(() =>
        /just a moment|attention required|cf-browser-verification|verify you are human/i.test(
          `${document.title || ""} ${(document.body?.innerText || "").slice(0, 1000)}`,
        ),
      )
      .catch(() => false);

    if ((antiBotDetected || challengeTextHit) && itemsByKey.size === 0) {
      console.log(
        `[tropical] antibot detected (net=${antiBotDetected}, text=${challengeTextHit}) — aborting cleanly without bypass`,
      );
      await context.close().catch(() => {});
      return {
        blocked: true,
        reason:
          "Proteção antibot (Cloudflare) detectada no catálogo Glide da Tropical Móveis — abortado por segurança. Atualize a Tropical pela aba Estoque → Conferência em lote ou Sincronizar raspagem vinculada.",
        items: [],
      };
    }

    await page.waitForTimeout(3000);

    // Scroll main list to trigger lazy Glide data loading
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, 1200).catch(() => {});
      await page.waitForTimeout(700);
    }

    const layer1Count = itemsByKey.size;

    // Determine which known Tropical products were already resolved by Layer 1
    const resolvedRowIds = new Set();
    const resolvedRefTokens = new Set();
    for (const item of itemsByKey.values()) {
      const rId = extractGlideRowId(item.url) || item.externalId || "";
      if (rId) resolvedRowIds.add(rId);
      for (const ref of [item.sku, ...(item.references || [])]) {
        for (const tok of extractReferenceTokens(ref)) resolvedRefTokens.add(tok);
      }
    }

    const unresolvedTargets = allTargets
      .filter((target) => {
        if (target.rowId && resolvedRowIds.has(target.rowId)) return false;
        const skuTokens = extractReferenceTokens(target.sku);
        if (skuTokens.some((tok) => resolvedRefTokens.has(tok))) return false;
        return true;
      })
      .slice(0, MAX_DETAIL_URLS);

    // Layer 2: Warm-context detail fallback only for unresolved items
    let detailProbed = 0;
    const deadline = Date.now() + DETAIL_BUDGET_MS;
    if (unresolvedTargets.length > 0 && Date.now() < deadline) {
      let cursor = 0;
      const workerCount = Math.min(DETAIL_CONCURRENCY, unresolvedTargets.length);
      const workers = Array.from({ length: workerCount }, async () => {
        const detailPage = await context.newPage();
        try {
          while (cursor < unresolvedTargets.length && Date.now() < deadline) {
            const target = unresolvedTargets[cursor++];
            detailProbed++;
            try {
              await detailPage.goto(target.url, {
                waitUntil: "domcontentloaded",
                timeout: 15_000,
              });
              await detailPage
                .waitForFunction(
                  () =>
                    /TROP|DISPON[IÍ]VEL|INDISPON[IÍ]VEL|ESGOTAD/i.test(
                      document.body?.innerText || "",
                    ),
                  { timeout: 12_000 },
                )
                .catch(() => {});
              let lines = await detailPage
                .evaluate(() =>
                  (document.body?.innerText || "")
                    .split(/\r?\n/)
                    .map((l) => l.trim())
                    .filter(Boolean),
                )
                .catch(() => []);
              if (lines.length < 3) {
                lines = await extractShadowTextLines(detailPage);
              }
              if (!lines.length) continue;

              const joined = lines.join(" \n ");
              const refMatches = joined.match(/\bTROP\s*[-_:]?\s*\d{3,}\b/gi) || [];
              const availability = classifyTropicalAvailabilityTexts(lines);
              if (refMatches.length > 0 || availability !== "unknown") {
                const candidateTitle =
                  target.name ||
                  lines.find(
                    (line) =>
                      line.length >= 6 && line.length <= 100 && line === line.toUpperCase(),
                  ) ||
                  "";
                if (candidateTitle) {
                  registerItem({
                    ...(target.rowId ? { externalId: target.rowId } : {}),
                    sku: target.sku || refMatches[0] || undefined,
                    references: [
                      ...new Set([target.rowId, target.sku, ...refMatches].filter(Boolean)),
                    ],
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

    const extraDiag =
      layer1Count === 0
        ? ` sampleNet=${seenResponseSamples.slice(0, 5).join(",") || "none"}`
        : "";
    console.log(
      `[tropical] netResponses=${netResponses} matchedNet=${matchedNet} layer1=${layer1Count} unresolved=${unresolvedTargets.length} detailProbed=${detailProbed} totalItems=${itemsByKey.size}${extraDiag}`,
    );

    await context.close().catch(() => {});
    return {
      items: [...itemsByKey.values()],
      meta: {
        netResponses,
        matchedNet,
        layer1Count,
        detailProbed,
      },
    };
  } finally {
    await browser.close().catch(() => {});
  }
}
