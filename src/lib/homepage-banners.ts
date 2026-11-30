export interface HomepageBanner {
  position: number;
  image_url: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  cta_label: string;
  cta_href: string;
  active: boolean;
  updated_at: string;
}

export type HomepageBannerInput = Omit<HomepageBanner, "updated_at">;

// Approved artwork pair: one independent composition per viewport.
const bannerImage = (date: string, name: string, format: string) =>
  `https://www.mobimb.com.br/banners/mobi-${date}-${name}-${format}.webp`;
export const DEFAULT_HOMEPAGE_BANNERS: HomepageBanner[] = [
  {
    position: 1,
    image_url: bannerImage("20261130", "natal", "desktop"),
    eyebrow: "",
    title: "Natal Mobi — Conforto para receber bem",
    subtitle: "",
    cta_label: "Conheça nossas opções",
    cta_href: "/produto/alpoim-7334",
    active: true,
    updated_at: "",
  },
  {
    position: 2,
    image_url: bannerImage("20261117", "genova", "desktop"),
    eyebrow: "",
    title: "Sofá Genova retrátil e reclinável — 2,30 m",
    subtitle: "",
    cta_label: "Conheça o Genova",
    cta_href:
      "/produto/estofado-retratil-reclinavel-genova-230-2x90-molas-ensacadas-veludo-in-6750-6769-230",
    active: true,
    updated_at: "",
  },
  {
    position: 3,
    image_url: bannerImage("20261117", "sara", "desktop"),
    eyebrow: "",
    title: "Sofá Sara com baú — 1,98 m",
    subtitle: "",
    cta_label: "Conheça o Sara",
    cta_href: "/produto/alpoim-9602",
    active: true,
    updated_at: "",
  },
];

/** Retains mobile pairing for the existing single-image database contract. */
export function approvedBannerArtwork(imageUrl: string) {
  const banner = DEFAULT_HOMEPAGE_BANNERS.find((item) => item.image_url === imageUrl);
  return banner
    ? {
        mobile: imageUrl.replace("-desktop.webp", "-mobile.webp"),
        background: banner.position === 1 ? "#f0eadc" : "#252f27",
      }
    : undefined;
}

/** Resolves public banner destination. */
export function resolvePublicBannerHref(
  banner: Pick<HomepageBanner, "image_url" | "title" | "cta_href">,
): string {
  return banner.cta_href;
}

export const HOMEPAGE_BANNERS_QUERY_KEY = ["homepage-banners"] as const;
