import { createFileRoute } from "@tanstack/react-router";
import { RegionalStoreLanding } from "@/components/RegionalStoreLanding";
import { homepageProductsQueryOptions } from "@/lib/products.functions";
import { buildRegionalPageHead, getRegionalPage } from "@/lib/regional-pages";

const page = getRegionalPage("moveis-nilopolis");

export const Route = createFileRoute("/moveis-nilopolis")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(homepageProductsQueryOptions()).catch(() => undefined),
  head: () => buildRegionalPageHead(page),
  component: NilopolisPage,
});

function NilopolisPage() {
  return <RegionalStoreLanding page={page} initialHomepage={Route.useLoaderData()} />;
}
