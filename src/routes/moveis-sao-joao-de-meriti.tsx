import { createFileRoute } from "@tanstack/react-router";
import { RegionalStoreLanding } from "@/components/RegionalStoreLanding";
import { homepageProductsQueryOptions } from "@/lib/products.functions";
import { buildRegionalPageHead, getRegionalPage } from "@/lib/regional-pages";

const page = getRegionalPage("moveis-sao-joao-de-meriti");

export const Route = createFileRoute("/moveis-sao-joao-de-meriti")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(homepageProductsQueryOptions()).catch(() => undefined),
  head: () => buildRegionalPageHead(page),
  component: SaoJoaoDeMeritiPage,
});

function SaoJoaoDeMeritiPage() {
  return <RegionalStoreLanding page={page} initialHomepage={Route.useLoaderData()} />;
}
