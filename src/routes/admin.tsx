import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const AdminPageView = lazy(() =>
  import("@/components/AdminPageView").then((m) => ({ default: m.AdminPage })),
);

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [{ title: "Admin | Mobi" }, { name: "robots", content: "noindex,nofollow" }],
  }),
  component: AdminRoutePage,
});

function AdminRoutePage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-md px-[5%] py-20 text-center text-text-light">
          Carregando painel…
        </div>
      }
    >
      <AdminPageView />
    </Suspense>
  );
}
