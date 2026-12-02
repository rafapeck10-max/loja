import { Link } from "@tanstack/react-router";
import type { AnchorHTMLAttributes } from "react";

export function InternalLink({
  href,
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  if (!href.startsWith("/") || href.startsWith("//")) {
    return (
      <a href={href} {...props}>
        {children}
      </a>
    );
  }

  const url = new URL(href, "https://www.mobimb.com.br");
  const search: Record<string, string | boolean | number> = {};
  for (const [key, value] of url.searchParams.entries()) {
    if (value === "true") search[key] = true;
    else if (value === "false") search[key] = false;
    else if (/^\d+$/.test(value)) search[key] = Number(value);
    else search[key] = value;
  }
  const hasSearch = Object.keys(search).length > 0;
  const hash = url.hash ? url.hash.slice(1) : undefined;

  return (
    <Link
      to={url.pathname as never}
      {...(hasSearch
        ? { search: search as never }
        : url.pathname === "/"
          ? { search: {} as never }
          : {})}
      {...(hash ? { hash } : {})}
      {...(props as Record<string, unknown>)}
    >
      {children}
    </Link>
  );
}
