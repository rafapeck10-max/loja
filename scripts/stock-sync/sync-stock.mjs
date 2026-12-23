import { appendFile, readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import {
  SUPPLIER_CANONICAL_NAMES,
  matchesCanonicalSupplier,
  planSupplierStockSync,
} from "../../src/lib/stock-sync-engine.ts";
import { crawlAlpoim } from "./crawlers/alpoim.mjs";
import { crawlTropical } from "./crawlers/tropical.mjs";
import { crawlSrMoveis } from "./crawlers/sr-moveis.mjs";

const ALL_SUPPLIERS = ["alpoim", "tropical", "sr-moveis"];

function isNewSupabaseApiKey(value) {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function createSupabaseFetch(supabaseKey) {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }
    if (
      isNewSupabaseApiKey(supabaseKey) &&
      headers.get("Authorization") === `Bearer ${supabaseKey}`
    ) {
      headers.delete("Authorization");
    }
    headers.set("apikey", supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

function parseCliArgs(argv) {
  let supplier = (process.env.STOCK_SYNC_SUPPLIER || "all").trim().toLowerCase();
  let dryRun = String(process.env.STOCK_SYNC_DRY_RUN || "").toLowerCase() === "true";
  let fixturePath = null;

  for (const arg of argv) {
    if (arg.startsWith("--supplier=")) {
      supplier = arg.slice("--supplier=".length).trim().toLowerCase();
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("--fixture=")) {
      fixturePath = arg.slice("--fixture=".length).trim();
    }
  }

  if (supplier !== "all" && !ALL_SUPPLIERS.includes(supplier)) {
    throw new Error(`Fornecedor inválido: "${supplier}". Use: all, alpoim, tropical, sr-moveis.`);
  }
  return {
    suppliers: supplier === "all" ? ALL_SUPPLIERS : [supplier],
    dryRun,
    fixturePath,
  };
}

const PAGE_SIZE = 500;

function getStoreApiConfig() {
  const adminPassword = (process.env.MOBI_ADMIN_PASSWORD || "").trim();
  const storeUrl = (process.env.MOBI_STORE_URL || "https://www.mobimb.com.br")
    .trim()
    .replace(/\/+$/, "");
  return { adminPassword, storeUrl };
}

async function fetchStoreDataViaStoreApi() {
  const { adminPassword, storeUrl } = getStoreApiConfig();
  const res = await fetch(`${storeUrl}/api/stock-sync`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-admin-password": adminPassword,
    },
    body: JSON.stringify({ action: "list" }),
  });
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`Erro ao ler catálogo via API da loja (HTTP ${res.status}): ${text}`);
  }
  const payload = await res.json();
  return {
    mode: "api",
    supabase: null,
    storeProducts: Array.isArray(payload.storeProducts) ? payload.storeProducts : [],
    scrapedProducts: Array.isArray(payload.scrapedProducts) ? payload.scrapedProducts : [],
  };
}

async function applyUpdatesViaStoreApi(updates, sourceLabel) {
  const { adminPassword, storeUrl } = getStoreApiConfig();
  const bodyUpdates = updates.map((u) => ({ id: u.id, status: u.nextStatus }));
  const res = await fetch(`${storeUrl}/api/stock-sync`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-admin-password": adminPassword,
    },
    body: JSON.stringify({ action: "apply", updates: bodyUpdates, source: sourceLabel }),
  });
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`Erro ao aplicar estoque via API da loja (HTTP ${res.status}): ${text}`);
  }
  const payload = await res.json();
  return Number(payload.updated ?? 0);
}

async function fetchStoreDataFromSupabase() {
  const supabaseUrl = (process.env.SUPABASE_URL || "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!supabaseUrl || !serviceRoleKey) {
    const { adminPassword } = getStoreApiConfig();
    if (adminPassword) {
      return fetchStoreDataViaStoreApi();
    }
    throw new Error(
      "Configure MOBI_ADMIN_PASSWORD (recomendado) ou SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY para sincronizar com a loja.",
    );
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    global: { fetch: createSupabaseFetch(serviceRoleKey) },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });

  const storeProducts = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("produtos")
      .select(
        "id, nome, slug, sku, fornecedor, url_fornecedor, fonte_preco, url_imagem, status_estoque, estoque_atualizado_em",
      )
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(`Erro ao ler public.produtos: ${error.message}`);
    const batch = data ?? [];
    storeProducts.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  const scrapedProducts = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("scraped_products")
      .select("product_id, supplier, source_url")
      .not("source_url", "is", null)
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      console.warn(`Aviso ao ler scraped_products: ${error.message}`);
      break;
    }
    const batch = data ?? [];
    scrapedProducts.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  return {
    mode: "supabase",
    supabase,
    storeProducts,
    scrapedProducts,
  };
}

async function applyUpdates(supabase, updates, sourceLabel) {
  const byStatus = new Map();
  for (const update of updates) {
    const bucket = byStatus.get(update.nextStatus) ?? [];
    bucket.push(update.id);
    byStatus.set(update.nextStatus, bucket);
  }

  const now = new Date().toISOString();
  let applied = 0;
  for (const [status, ids] of byStatus.entries()) {
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const { data: rows, error } = await supabase
        .from("produtos")
        .update({
          status_estoque: status,
          estoque_atualizado_em: now,
          estoque_fonte: sourceLabel,
        })
        .in("id", chunk)
        .select("id");
      if (error) throw new Error(`Erro ao atualizar public.produtos (${status}): ${error.message}`);
      applied += rows?.length ?? 0;
    }
  }
  return applied;
}

function buildMarkdownSummary(reports, dryRun) {
  const lines = [
    `## Sincronização Automática de Estoque${dryRun ? " (DRY RUN)" : ""}`,
    "",
    "| Distribuidora | Status | Remotos | Loja | Match | Disponível | Esgotado | Revisar | Aplicados |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const r of reports) {
    const matchPct = r.plan ? `${Math.round(r.plan.matchRate * 100)}%` : "—";
    lines.push(
      `| ${r.label} | ${r.status} | ${r.plan?.remoteCount ?? 0} | ${r.plan?.storeCount ?? r.storeCount ?? 0} | ${matchPct} | ${r.plan?.counts.toDisponivel ?? 0} | ${r.plan?.counts.toEsgotado ?? 0} | ${r.plan?.counts.toRevisar ?? 0} | ${r.applied} |`,
    );
  }
  const notes = reports.filter((r) => r.note);
  if (notes.length) {
    lines.push("", "### Observações");
    for (const r of notes) {
      lines.push(`- **${r.label}:** ${r.note}`);
    }
  }
  const withSamples = reports.filter((r) => r.plan && !r.plan.aborted && r.plan.updates.length > 0);
  if (withSamples.length) {
    lines.push("", "### Amostras de alterações");
    for (const r of withSamples) {
      const esgotados = r.plan.updates.filter((u) => u.nextStatus === "esgotado").slice(0, 5);
      const revisar = r.plan.updates.filter((u) => u.nextStatus === "revisar").slice(0, 5);
      if (esgotados.length) {
        lines.push(`- **${r.label} → Esgotado (${r.plan.counts.toEsgotado} total):**`);
        for (const u of esgotados) lines.push(`  - ${u.nome} — ${u.reason}`);
      }
      if (revisar.length) {
        lines.push(`- **${r.label} → Revisar (${r.plan.counts.toRevisar} total):**`);
        for (const u of revisar) lines.push(`  - ${u.nome} — ${u.reason}`);
      }
    }
  }
  return lines.join("\n") + "\n";
}

async function main() {
  const { suppliers, dryRun, fixturePath } = parseCliArgs(process.argv.slice(2));
  let transportMode = "fixture";
  let supabase = null;
  let storeProducts = [];
  let scrapedProducts = [];
  let fixtureRemote = null;

  if (fixturePath) {
    const raw = JSON.parse(await readFile(fixturePath, "utf8"));
    storeProducts = Array.isArray(raw.storeProducts) ? raw.storeProducts : [];
    scrapedProducts = Array.isArray(raw.scrapedProducts) ? raw.scrapedProducts : [];
    fixtureRemote = raw.remoteBySupplier || {};
  } else {
    const loaded = await fetchStoreDataFromSupabase();
    transportMode = loaded.mode;
    supabase = loaded.supabase;
    storeProducts = loaded.storeProducts;
    scrapedProducts = loaded.scrapedProducts;
  }

  const reports = [];
  for (const slug of suppliers) {
    const label = SUPPLIER_CANONICAL_NAMES[slug];
    const supplierProducts = storeProducts.filter((p) =>
      matchesCanonicalSupplier(p.fornecedor, slug),
    );

    try {
      let crawlResult;
      if (fixtureRemote) {
        crawlResult = { items: Array.isArray(fixtureRemote[slug]) ? fixtureRemote[slug] : [] };
      } else if (slug === "alpoim") {
        crawlResult = await crawlAlpoim(supplierProducts);
      } else if (slug === "tropical") {
        crawlResult = await crawlTropical(supplierProducts, scrapedProducts);
      } else {
        crawlResult = await crawlSrMoveis();
      }

      if (crawlResult.skipped) {
        reports.push({
          slug,
          label,
          status: "Pulado",
          storeCount: supplierProducts.length,
          plan: null,
          applied: 0,
          note: crawlResult.reason,
        });
        continue;
      }

      if (crawlResult.blocked) {
        reports.push({
          slug,
          label,
          status: "Bloqueado (antibot)",
          storeCount: supplierProducts.length,
          plan: null,
          applied: 0,
          note: crawlResult.reason,
        });
        continue;
      }

      if (crawlResult.error) {
        reports.push({
          slug,
          label,
          status: "Erro",
          storeCount: supplierProducts.length,
          plan: null,
          applied: 0,
          note: crawlResult.error,
        });
        continue;
      }

      const plan = planSupplierStockSync({
        supplier: label,
        storeProducts: supplierProducts,
        remoteItems: crawlResult.items,
      });

      let applied = 0;
      let status = "Concluído";
      let note = null;

      if (plan.aborted) {
        status = "Abortado (trava)";
        note = plan.abortReason;
      } else if (dryRun) {
        status = "Simulado";
        note = `${plan.updates.length} alteração(ões) planejada(s), nenhuma gravada (--dry-run).`;
      } else if (plan.updates.length > 0) {
        if (transportMode === "api") {
          applied = await applyUpdatesViaStoreApi(plan.updates, `Robô ${label}`);
        } else if (supabase) {
          applied = await applyUpdates(supabase, plan.updates, `Robô ${label}`);
        }
      }

      reports.push({
        slug,
        label,
        status,
        storeCount: supplierProducts.length,
        plan,
        applied,
        note,
      });
    } catch (err) {
      reports.push({
        slug,
        label,
        status: "Erro",
        storeCount: supplierProducts.length,
        plan: null,
        applied: 0,
        note: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const markdown = buildMarkdownSummary(reports, dryRun);
  console.log(markdown);

  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, markdown, "utf8");
  }
}

main().catch((err) => {
  console.error(`[stock-sync] Falha fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
