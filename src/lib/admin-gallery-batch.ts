export type GalleryRow = {
  id: string;
  sku: string;
  slug: string;
  urls: string[];
};

export type GalleryProduct = {
  id: string;
  sku: string | null;
  slug: string;
  nome: string;
  url_imagem: string | null;
  imagens: string[] | null;
};

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function galleryUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 1000 || /\s/.test(value.trim()))
    throw new Error("Use URLs HTTPS válidas, sem espaços.");
  const url = new URL(value.trim());
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.hostname.startsWith("[") ||
    !/[a-z]/i.test(url.hostname) ||
    !url.hostname.includes(".") ||
    /\.(localhost|local|internal|invalid|test)$/i.test(url.hostname)
  )
    throw new Error("Use somente URLs HTTPS de imagem de uma fonte pública.");
  url.hash = "";
  return url.href;
}

export function validateGalleryRows(input: unknown): GalleryRow[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > 40)
    throw new Error("Inclua de 1 a 40 produtos por lote.");
  const ids = new Set<string>();
  return input.map((raw: unknown, i) => {
    if (!raw || typeof raw !== "object") throw new Error(`Linha ${i + 1} inválida.`);
    const { id, sku, slug, urls } = raw as Partial<GalleryRow>;
    if (
      typeof id !== "string" ||
      !UUID.test(id) ||
      ids.has(id.toLowerCase()) ||
      typeof sku !== "string" ||
      !sku.trim() ||
      sku.length > 120 ||
      typeof slug !== "string" ||
      !slug.trim() ||
      slug.length > 250 ||
      !Array.isArray(urls) ||
      urls.length < 1 ||
      urls.length > 4
    )
      throw new Error(`Linha ${i + 1}: confira ID único, SKU, slug e de 1 a 4 imagens.`);
    ids.add(id.toLowerCase());
    return {
      id: id.toLowerCase(),
      sku: sku.trim(),
      slug: slug.trim(),
      urls: [...new Set(urls.map(galleryUrl))],
    };
  });
}

export function readGalleryJsonl(raw: string): GalleryRow[] {
  if (raw.length > 170_000) throw new Error("Arquivo de lote muito grande.");
  return validateGalleryRows(
    raw
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line, i) => {
        try {
          return JSON.parse(line) as unknown;
        } catch {
          throw new Error(`JSON inválido na linha ${i + 1}.`);
        }
      }),
  );
}

function galleryKey(value: string): string {
  try {
    const u = new URL(value.trim());
    u.hash = "";
    return u.href;
  } catch {
    return value.trim();
  }
}

export function planGalleryRow(row: GalleryRow, current?: GalleryProduct) {
  if (!current || current.id !== row.id || current.sku !== row.sku || current.slug !== row.slug)
    return { status: "mismatch" as const, current, added: [], before: 0, after: 0 };
  if (!current.url_imagem?.trim())
    return { status: "no-cover" as const, current, added: [], before: 0, after: 0 };
  const keys = new Set(
    [current.url_imagem, ...(current.imagens ?? [])]
      .filter((v) => /^https?:\/\//i.test(v.trim()))
      .map(galleryKey),
  );
  const before = keys.size;
  const added = row.urls.filter((url) => {
    const key = galleryKey(url);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
  return {
    status: added.length ? ("ready" as const) : ("unchanged" as const),
    current,
    added,
    before,
    after: keys.size,
  };
}

export function galleryArrayFilter(values: string[]): string {
  return `{${values.map((s) => `"${s.replace(/[\\"]/g, "\\$&")}"`).join(",")}}`;
}
