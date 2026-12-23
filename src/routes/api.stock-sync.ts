import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { createHash, timingSafeEqual } from "node:crypto";
import { invalidatePublicCatalogCache } from "@/lib/products.functions";
import type { ProductStockStatus } from "@/lib/stock-monitor";

const BATCH_SIZE = 500;
const UPDATE_CHUNK_SIZE = 200;
const MAX_UPDATES_PER_REQUEST = 3000;
const ALLOWED_STATUSES = new Set<ProductStockStatus>([
  "nao_verificado",
  "disponivel",
  "esgotado",
  "revisar",
]);

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function passwordsMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return a.length === b.length && timingSafeEqual(a, b);
}

export const Route = createFileRoute("/api/stock-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const expectedPassword = process.env.ADMIN_PASSWORD;
        if (!expectedPassword) {
          return jsonResponse({ error: "ADMIN_PASSWORD não configurado." }, 503);
        }

        const providedPassword = request.headers.get("x-admin-password") ?? "";
        if (!providedPassword || !passwordsMatch(providedPassword, expectedPassword)) {
          return jsonResponse({ error: "Não autorizado." }, 401);
        }

        let payload: {
          action?: unknown;
          updates?: unknown;
          source?: unknown;
        };
        try {
          payload = (await request.json()) as typeof payload;
        } catch {
          return jsonResponse({ error: "Corpo JSON inválido." }, 400);
        }

        const action = String(payload?.action ?? "").trim();
        if (action !== "list" && action !== "apply") {
          return jsonResponse({ error: 'Ação inválida. Use "list" ou "apply".' }, 400);
        }

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

          if (action === "list") {
            const storeProducts = [];
            for (let offset = 0; ; offset += BATCH_SIZE) {
              const { data, error } = await supabaseAdmin
                .from("produtos")
                .select(
                  "id, nome, slug, sku, fornecedor, url_fornecedor, fonte_preco, url_imagem, status_estoque, estoque_atualizado_em",
                )
                .order("id", { ascending: true })
                .range(offset, offset + BATCH_SIZE - 1);
              if (error) throw new Error(error.message);
              const batch = data ?? [];
              storeProducts.push(...batch);
              if (batch.length < BATCH_SIZE) break;
            }

            const scrapedProducts = [];
            for (let offset = 0; ; offset += BATCH_SIZE) {
              const { data, error } = await supabaseAdmin
                .from("scraped_products")
                .select("product_id, supplier, source_url")
                .not("source_url", "is", null)
                .order("id", { ascending: true })
                .range(offset, offset + BATCH_SIZE - 1);
              if (error) throw new Error(error.message);
              const batch = data ?? [];
              scrapedProducts.push(...batch);
              if (batch.length < BATCH_SIZE) break;
            }

            return jsonResponse({ storeProducts, scrapedProducts }, 200);
          }

          // action === "apply"
          const rawUpdates = Array.isArray(payload.updates) ? payload.updates : [];
          const deduped = new Map<string, ProductStockStatus>();
          for (const entry of rawUpdates) {
            if (!entry || typeof entry !== "object") continue;
            const obj = entry as Record<string, unknown>;
            const id = String(obj.id ?? "").trim();
            const status = String(obj.status ?? "").trim() as ProductStockStatus;
            if (!id) continue;
            if (!ALLOWED_STATUSES.has(status)) {
              return jsonResponse({ error: `Status de estoque inválido: "${status}".` }, 400);
            }
            deduped.set(id, status);
            if (deduped.size > MAX_UPDATES_PER_REQUEST) {
              return jsonResponse(
                {
                  error: `Limite excedido (${MAX_UPDATES_PER_REQUEST} atualizações por requisição).`,
                },
                400,
              );
            }
          }

          const source =
            String(payload.source ?? "")
              .trim()
              .slice(0, 80) || "Robô de Estoque";
          if (!deduped.size) {
            return jsonResponse({ updated: 0 }, 200);
          }

          const byStatus = new Map<ProductStockStatus, string[]>();
          for (const [id, status] of deduped.entries()) {
            const bucket = byStatus.get(status) ?? [];
            bucket.push(id);
            byStatus.set(status, bucket);
          }

          const now = new Date().toISOString();
          let updated = 0;
          for (const [status, ids] of byStatus.entries()) {
            for (let i = 0; i < ids.length; i += UPDATE_CHUNK_SIZE) {
              const chunk = ids.slice(i, i + UPDATE_CHUNK_SIZE);
              const { data: rows, error } = await supabaseAdmin
                .from("produtos")
                .update({
                  status_estoque: status,
                  estoque_atualizado_em: now,
                  estoque_fonte: source,
                })
                .in("id", chunk)
                .select("id");
              if (error) throw new Error(error.message);
              updated += rows?.length ?? 0;
            }
          }

          invalidatePublicCatalogCache();
          return jsonResponse({ updated }, 200);
        } catch (err) {
          console.error(
            "[api/stock-sync] Falha:",
            err instanceof Error ? err.message : "Erro desconhecido",
          );
          return jsonResponse({ error: "Falha ao processar sincronização de estoque." }, 500);
        }
      },
    },
  },
});
