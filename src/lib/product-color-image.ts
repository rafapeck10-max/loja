function normalizeTokens(value: string): string[] {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2);
}

function imageBaseName(url: string): string {
  try {
    const pathname = new URL(url).pathname;
    const decoded = decodeURIComponent(pathname);
    const segment = decoded.split("/").pop() ?? "";
    return segment.replace(/\.[a-z0-9]{2,5}$/i, "");
  } catch {
    const segment = url.split("?")[0]?.split("#")[0]?.split("/").pop() ?? "";
    try {
      return decodeURIComponent(segment).replace(/\.[a-z0-9]{2,5}$/i, "");
    } catch {
      return segment.replace(/\.[a-z0-9]{2,5}$/i, "");
    }
  }
}

function hasConsecutiveSequence(haystack: string[], needle: string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    let matches = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

/** Find the gallery image index whose filename best matches the selected color name. */
export function findColorImageIndex(
  images: readonly string[],
  color: string | null | undefined,
): number {
  if (!color?.trim() || images.length === 0) return -1;
  const colorTokens = normalizeTokens(color);
  if (colorTokens.length === 0) return -1;

  let allTokenMatchIndex = -1;
  for (let i = 0; i < images.length; i += 1) {
    const src = images[i];
    if (!src) continue;
    const fileTokens = normalizeTokens(imageBaseName(src));
    if (fileTokens.length === 0) continue;
    if (hasConsecutiveSequence(fileTokens, colorTokens)) return i;
    if (allTokenMatchIndex === -1 && colorTokens.every((token) => fileTokens.includes(token))) {
      allTokenMatchIndex = i;
    }
  }

  return allTokenMatchIndex;
}
