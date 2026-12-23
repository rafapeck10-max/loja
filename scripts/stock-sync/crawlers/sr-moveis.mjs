import { parseSrMoveisRecords } from "../../../src/lib/stock-sync-engine.ts";

const SR_LOGIN_URL = "https://srmoveisatacadao.com.br/novomilenio26/#/login";
const MAX_NAV_CLICKS = 35;
const MAX_CRAWL_MS = 90_000;

async function hasCaptcha(page) {
  return page.evaluate(() => {
    return Boolean(
      document.querySelector(
        'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .g-recaptcha, .cf-turnstile, .h-captcha',
      ),
    );
  });
}

async function scrapeDomCards(page) {
  return page.evaluate(() => {
    const out = [];
    const imgs = [...document.querySelectorAll('img[src*="/imagem/"]')];
    for (const img of imgs) {
      const card = img.closest("article, li, [class*='card'], [class*='product'], [class*='item'], div") || img.parentElement;
      const text = (card?.innerText || "").replace(/\s+/g, " ").trim();
      const firstLine = text.split(/\n/)[0]?.trim() || img.getAttribute("alt")?.trim() || "";
      if (!firstLine || firstLine.length < 3) continue;
      let status = "";
      if (/indispon[ií]vel|esgotad|sem estoque/i.test(text)) status = "esgotado";
      else if (/\bdispon[ií]vel\b|em estoque/i.test(text)) status = "disponivel";
      out.push({
        nome: firstLine.slice(0, 180),
        imagem: img.getAttribute("src") || "",
        ...(status ? { status } : {}),
      });
    }
    return out;
  });
}

export async function crawlSrMoveis() {
  const user = (process.env.SR_MOVEIS_USER || "").trim();
  const pass = (process.env.SR_MOVEIS_PASS || "").trim();
  if (!user || !pass) {
    return {
      skipped: true,
      reason: "Configure os secrets SR_MOVEIS_USER e SR_MOVEIS_PASS no GitHub.",
      items: [],
    };
  }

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
  const jsonPayloads = [];
  const domCards = [];

  try {
    const context = await browser.newContext({
      locale: "pt-BR",
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();

    // Capture catalog JSON payloads without touching auth/login traffic or logging credentials
    page.on("response", async (response) => {
      try {
        const url = response.url();
        if (/\/(?:login|auth|token|signin|logout)\b/i.test(url)) return;
        const contentType = response.headers()["content-type"] || "";
        if (!contentType.includes("json")) return;
        if (!response.ok()) return;
        const data = await response.json();
        jsonPayloads.push(data);
      } catch {
        // Ignore unreadable responses
      }
    });

    await page.goto(SR_LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForTimeout(2500);

    if (await hasCaptcha(page)) {
      return {
        blocked: true,
        reason: "CAPTCHA detectado no portal SR Móveis — abortado com segurança.",
        items: [],
      };
    }

    const userInput = page.locator('input[placeholder="Usuário"], input[type="text"]').first();
    const passInput = page.locator('input[placeholder="Senha"], input[type="password"]').first();
    const submitBtn = page.locator('button[type="submit"]').first();

    await userInput.fill(user);
    await passInput.fill(pass);
    await submitBtn.click();

    // Wait up to 15s for login to complete (URL leaves #/login or product imagery appears)
    const loginDeadline = Date.now() + 15_000;
    while (Date.now() < loginDeadline) {
      await page.waitForTimeout(800);
      if (await hasCaptcha(page)) {
        return {
          blocked: true,
          reason: "CAPTCHA detectado após login no portal SR Móveis — abortado com segurança.",
          items: [],
        };
      }
      const leftLogin = !page.url().includes("#/login");
      const hasProducts = (await page.locator('img[src*="/imagem/"]').count()) > 0;
      if ((leftLogin && (hasProducts || jsonPayloads.length > 0)) || hasProducts) break;
    }

    if (page.url().includes("#/login")) {
      return {
        error: "Falha no login do portal SR Móveis (verifique SR_MOVEIS_USER e SR_MOVEIS_PASS).",
        items: [],
      };
    }

    const crawlDeadline = Date.now() + MAX_CRAWL_MS;
    await page.waitForTimeout(2500);

    // Scroll to load initial gallery
    for (let i = 0; i < 6 && Date.now() < crawlDeadline; i++) {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(600);
    }
    domCards.push(...(await scrapeDomCards(page)));

    // Walk visible category tabs / pagination buttons cleanly (capped at 35 clicks / 90s)
    const clickedLabels = new Set();
    let clicks = 0;
    while (clicks < MAX_NAV_CLICKS && Date.now() < crawlDeadline) {
      const nextTarget = await page.evaluate((seen) => {
        const seenSet = new Set(seen);
        const candidates = [...document.querySelectorAll("button, a")].filter((el) => {
          const text = (el.textContent || "").replace(/\s+/g, " ").trim();
          if (!text || text.length > 40) return false;
          if (/sair|logout|entrar|whatsapp|voltar|fechar|cancelar/i.test(text)) return false;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return false;
          if (el.hasAttribute("disabled")) return false;
          return !seenSet.has(text);
        });
        const nextBtn = candidates.find((el) =>
          /^(pr[óo]xim[ao]|>|»|carregar mais|ver mais)$/i.test(
            (el.textContent || "").replace(/\s+/g, " ").trim(),
          ),
        );
        if (nextBtn) {
          return (nextBtn.textContent || "").replace(/\s+/g, " ").trim();
        }
        return null;
      }, [...clickedLabels]);

      if (!nextTarget) break;
      clickedLabels.add(nextTarget);
      clicks++;
      await page
        .locator("button, a")
        .filter({ hasText: nextTarget })
        .first()
        .click({ timeout: 4000 })
        .catch(() => {});
      await page.waitForTimeout(1500);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(500);
      domCards.push(...(await scrapeDomCards(page)));
    }

    const items = parseSrMoveisRecords([...jsonPayloads, domCards]);
    await context.close().catch(() => {});
    return {
      items,
      meta: {
        jsonPayloadsCaptured: jsonPayloads.length,
        domCardsCaptured: domCards.length,
        navClicks: clicks,
      },
    };
  } finally {
    await browser.close().catch(() => {});
  }
}
