import { createFileRoute } from "@tanstack/react-router";
import { RegionalStoreLanding } from "@/components/RegionalStoreLanding";
import { homepageProductsQueryOptions } from "@/lib/products.functions";
import { buildRegionalPageHead, getRegionalPage } from "@/lib/regional-pages";

const page = getRegionalPage("moveis-mesquita");

export const Route = createFileRoute("/moveis-mesquita")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(homepageProductsQueryOptions()).catch(() => undefined),
  head: () => buildRegionalPageHead(page),
  component: MesquitaPage,
});

function MesquitaPage() {
  return <RegionalStoreLanding page={page} initialHomepage={Route.useLoaderData()} />;
}
