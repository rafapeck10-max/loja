import { useState } from "react";
import { adminGalleryBatch } from "@/lib/admin.functions";
import { readGalleryJsonl, type GalleryRow } from "@/lib/admin-gallery-batch";

const statuses: Record<string, string> = {
  ready: "Pronto para incluir",
  unchanged: "Sem novas fotos",
  mismatch: "ID, SKU e slug não correspondem",
  "no-cover": "Sem capa cadastrada: não alterado",
  published: "Salvo no catálogo",
  conflict: "Cadastro alterado: não sobrescrito",
  error: "Falha ao salvar: confira o cadastro",
  unconfirmed: "Resultado incerto: confira antes de tentar de novo",
};

export function GalleryBatchPanel({
  password,
  onChanged,
}: {
  password: string;
  onChanged: () => Promise<void>;
}) {
  const [raw, setRaw] = useState("");
  const [review, setReview] = useState<{
    rows: GalleryRow[];
    result: Awaited<ReturnType<typeof adminGalleryBatch>>;
  } | null>(null);
  const [ack, setAck] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(publish: boolean) {
    if (busy || (publish && (!review || !ack || done))) return;
    setBusy(true);
    setError("");
    if (!publish) {
      setReview(null);
      setAck(false);
      setDone(false);
    }
    try {
      const rows = publish && review ? review.rows : readGalleryJsonl(raw);
      const confirm = publish ? review?.result.checksum : undefined;
      const result = await adminGalleryBatch({ data: { password, rows, confirm } });
      setReview({ rows, result });
      setDone(publish);
      if (publish && result.changed) await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível conferir o lote.");
      if (publish) setDone(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="aw-card p-4 mb-4">
      <summary className="cursor-pointer min-h-11 py-2 font-semibold">Fotos em lote</summary>
      <p className="mb-3 text-sm">
        Apenas fotos extras. Capa, preço e demais campos não são alterados.
      </p>
      <label className="block text-sm font-semibold" htmlFor="gallery-batch">
        Manifesto JSONL (uma linha por produto: id, sku, slug, urls)
      </label>
      <textarea
        id="gallery-batch"
        rows={5}
        className="w-full border rounded p-2 font-mono text-sm"
        value={raw}
        onChange={(event) => {
          setRaw(event.target.value);
          setReview(null);
          setAck(false);
          setDone(false);
          setError("");
        }}
        disabled={busy}
        maxLength={170_000}
        spellCheck={false}
      />
      <button
        type="button"
        className="aw-action min-h-11 mt-2"
        disabled={busy || !raw.trim()}
        onClick={() => void run(false)}
      >
        {busy ? "Processando…" : "Conferir prévia"}
      </button>
      {error && (
        <p role="alert" className="mt-2">
          {error}
        </p>
      )}
      {review && (
        <section aria-label="Resultado do lote" className="mt-4">
          <ul className="space-y-2">
            {review.result.results.map((item) => (
              <li key={item.id} className="border rounded p-3">
                <strong>
                  {item.nome || item.slug} · {item.sku}
                </strong>
                <p>
                  {statuses[item.status] ?? item.status}
                  {item.before > 0 ? ` · ${item.before} → ${item.after} fotos distintas` : ""}
                </p>
                {item.cover?.startsWith("https://") && (
                  <a
                    className="underline mr-4 inline-block py-2"
                    href={item.cover}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Ver capa atual
                  </a>
                )}
                {item.added.map((url, i) => (
                  <a
                    className="underline mr-4 inline-block py-2"
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Ver foto extra {i + 1}
                  </a>
                ))}
                {done && item.status === "published" && (
                  <a
                    className="underline inline-block py-2"
                    href={`/produto/${encodeURIComponent(item.slug)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Conferir na loja
                  </a>
                )}
              </li>
            ))}
          </ul>
          {!done && review.result.results.some((item) => item.status === "ready") && (
            <>
              <label className="flex gap-2 items-center min-h-11 my-2">
                <input
                  type="checkbox"
                  checked={ack}
                  onChange={(event) => setAck(event.target.checked)}
                  disabled={busy}
                />
                Conferi o modelo, o acabamento e a autorização de uso das fotos extras.
              </label>
              <button
                type="button"
                className="aw-action admin-btn-primary min-h-11"
                disabled={busy || !ack}
                onClick={() => void run(true)}
              >
                Publicar fotos extras
              </button>
            </>
          )}
        </section>
      )}
    </details>
  );
}
