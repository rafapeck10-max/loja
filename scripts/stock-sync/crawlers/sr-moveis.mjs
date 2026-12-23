import { parseSrMoveisRecords } from "../../../src/lib/stock-sync-engine.ts";

const SR_LOGIN_URL = "https://srmoveisatacadao.com.br/novomilenio26/#/login";
const SR_CATALOG_ENDPOINTS = [
  "https://srmoveisatacadao.com.br/apinovo/DataProdutos/GetAllProduto/?autonumeroEmpresa=1",
  "https://srmoveisatacadao.com.br/apinovo/dataprodutos/GetPesquisaTodosItens?pesquisa=&autonumeroEmpresa=1",
  "https://srmoveisatacadao.com.br/apinovo/dataprodutos/GetProduto?soComFotos=false&autonumeroEmpresa=1",
];
const MAX_NAV_CLICKS = 20;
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
      const card =
        img.closest("article, li, [class*='card'], [class*='product'], [class*='item'], div") ||
        img.parentElement;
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
  let capturedAuthHeader = "";
  let capturedEmpresaCnpj = "";

  try {
    const context = await browser.newContext({
      locale: "pt-BR",
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();

    // Capture auth headers in memory only (NEVER print or log values!)
    page.on("request", (req) => {
      try {
        if (!req.url().includes("/apinovo/")) return;
        const headers = req.headers();
        if (headers.authorization && headers.authorization.toLowerCase().startsWith("bearer ")) {
          capturedAuthHeader = headers.authorization;
        }
        if (headers.empresa_cnpj) {
          capturedEmpresaCnpj = headers.empresa_cnpj;
        }
      } catch {
        // Ignore header inspection errors
      }
    });

    // Capture catalog JSON payloads without touching auth/login traffic or logging credentials
    page.on("response", async (response) => {
      try {
        const url = response.url();
        if (/\/(?:login|auth|token|signin|logout|GetClienteSenha|GetFuncionarioSenha)\b/i.test(url)) {
          return;
        }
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

    // Wait for initial post-login requests so Bearer token + Empresa_CNPJ headers are captured
    await page.waitForTimeout(2500);

    let apiFetchedArrays = 0;
    let apiFetchedRows = 0;
    const apiStatuses = [];

    const apiResult = await page.evaluate(
      async ({ endpoints, authHeader, empresaCnpj }) => {
        const headers = { accept: "application/json, text/plain, */*" };
        if (authHeader) headers.Authorization = authHeader;
        if (empresaCnpj) headers.Empresa_CNPJ = empresaCnpj;

        const fetched = [];
        const statuses = [];
        for (const url of endpoints) {
          try {
            const res = await fetch(url, { headers });
            const shortPath = new URL(url).pathname;
            if (!res.ok) {
              statuses.push(`${shortPath}:${res.status}`);
              continue;
            }
            const data = await res.json();
            const len = Array.isArray(data) ? data.length : 0;
            statuses.push(`${shortPath}:${res.status}(${len})`);
            if (Array.isArray(data) && data.length > 0) {
              fetched.push(data);
              if (data.length >= 100) break;
            }
          } catch (err) {
            statuses.push(`${new URL(url).pathname}:err`);
          }
        }
        return { fetched, statuses };
      },
      {
        endpoints: SR_CATALOG_ENDPOINTS,
        authHeader: capturedAuthHeader,
        empresaCnpj: capturedEmpresaCnpj,
      },
    );

    apiStatuses.push(...(apiResult.statuses || []));
    let largestArr = [];
    for (const arr of apiResult.fetched || []) {
      apiFetchedArrays++;
      apiFetchedRows += arr.length;
      if (arr.length > largestArr.length) largestArr = arr;
      jsonPayloads.push(arr);
    }

    if (largestArr.length > 0 && largestArr[0] && typeof largestArr[0] === "object") {
      const toNum = (v) => {
        if (typeof v === "number" && Number.isFinite(v)) return v;
        if (typeof v === "string" && /^-?\d+(?:[.,]\d+)?$/.test(v.trim())) {
          return Number(v.trim().replace(",", "."));
        }
        return null;
      };
      const counts = {
        saldoPos: 0,
        saldoZero: 0,
        QTDEPos: 0,
        QTDEZero: 0,
        qtdePos: 0,
        qtdeZero: 0,
      };
      for (const row of largestArr) {
        if (!row || typeof row !== "object") continue;
        const s = toNum(row.saldo ?? row.SALDO);
        if (s !== null) {
          if (s > 0) counts.saldoPos++;
          else counts.saldoZero++;
        }
        const Q = toNum(row.QTDE);
        if (Q !== null) {
          if (Q > 0) counts.QTDEPos++;
          else counts.QTDEZero++;
        }
        const q = toNum(row.qtde);
        if (q !== null) {
          if (q > 0) counts.qtdePos++;
          else counts.qtdeZero++;
        }
      }
      const samples = largestArr.slice(0, 2).map((row) => ({
        AUTONUMERO: row?.AUTONUMERO ?? row?.autonumero,
        saldo: row?.saldo ?? row?.SALDO,
        QTDE: row?.QTDE,
        qtde: row?.qtde,
        estoque: row?.estoque ?? row?.ESTOQUE,
        ativo: row?.ativo ?? row?.ATIVO,
      }));
      console.log(
        `[sr-moveis-diag] keys=${JSON.stringify(Object.keys(largestArr[0]))} counts=${JSON.stringify(counts)} samples=${JSON.stringify(samples)}`,
      );
    }

    // DOM fallback only if direct authenticated API calls returned fewer than 100 rows
    let clicks = 0;
    if (apiFetchedRows < 100) {
      const crawlDeadline = Date.now() + MAX_CRAWL_MS;
      for (let i = 0; i < 6 && Date.now() < crawlDeadline; i++) {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await page.waitForTimeout(600);
      }
      domCards.push(...(await scrapeDomCards(page)));

      const clickedLabels = new Set();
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
          return nextBtn ? (nextBtn.textContent || "").replace(/\s+/g, " ").trim() : null;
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
        await page.waitForTimeout(1200);
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await page.waitForTimeout(500);
        domCards.push(...(await scrapeDomCards(page)));
      }
    }

    const items = parseSrMoveisRecords([...jsonPayloads, domCards]);
    console.log(
      `[sr-moveis] auth=${Boolean(capturedAuthHeader)} cnpj=${Boolean(capturedEmpresaCnpj)} api=${apiStatuses.join(",")} fetchedArrays=${apiFetchedArrays} fetchedRows=${apiFetchedRows} jsonPayloads=${jsonPayloads.length} domCards=${domCards.length} items=${items.length}`,
    );

    await context.close().catch(() => {});
    return {
      items,
      meta: {
        jsonPayloadsCaptured: jsonPayloads.length,
        apiFetchedRows,
        domCardsCaptured: domCards.length,
        navClicks: clicks,
      },
    };
  } finally {
    await browser.close().catch(() => {});
  }
}
