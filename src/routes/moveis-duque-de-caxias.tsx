import { createFileRoute } from "@tanstack/react-router";
import { RegionalStoreLanding } from "@/components/RegionalStoreLanding";
import { homepageProductsQueryOptions } from "@/lib/products.functions";
import { buildRegionalPageHead, getRegionalPage } from "@/lib/regional-pages";

const page = getRegionalPage("moveis-duque-de-caxias");

export const Route = createFileRoute("/moveis-duque-de-caxias")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(homepageProductsQueryOptions()).catch(() => undefined),
  head: () => buildRegionalPageHead(page),
  component: DuqueDeCaxiasPage,
});

function DuqueDeCaxiasPage() {
  return <RegionalStoreLanding page={page} initialHomepage={Route.useLoaderData()} />;
}
