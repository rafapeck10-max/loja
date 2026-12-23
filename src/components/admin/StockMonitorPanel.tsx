import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  FileUp,
  Link2,
  ListChecks,
  Play,
  RefreshCw,
  Search,
  Settings2,
  Square,
} from "lucide-react";
import { toast } from "sonner";
import {
  applyProductStockChanges,
  checkSupplierProductUrls,
  getStockSyncWorkflowStatus,
  syncAlpoimCatalogNow,
  syncScrapedStockToProducts,
  triggerStockSyncWorkflow,
  type AlpoimSyncNowResult,
  type ProdutoAdmin,
  type StockSyncWorkflowStatus,
} from "@/lib/admin.functions";
import { ProductIdentity } from "@/components/admin/ProductThumbnail";
import {
  isStockCheckStale,
  normalizeStockStatus,
  reconcileStockList,
  resolveSupplierPortalInfo,
  sortStockQueue,
  summarizeSupplierStock,
  type ProductStockStatus,
  type StockListMode,
  type StockListReconciliation,
  type StockQueueSort,
  type SupplierUrlCheckResult,
} from "@/lib/stock-monitor";

type SubTab = "queue" | "url-check" | "batch";
type QueueStatusFilter = "all" | "pending_or_stale" | "revisar" | "disponivel" | "esgotado";

const PAGE_SIZE = 30;
const URL_BATCH_SIZE = 20;

const STATUS_LABELS: Record<ProductStockStatus, string> = {
  disponivel: "Disponível",
  esgotado: "Esgotado",
  revisar: "Em revisão",
  nao_verificado: "Não verificado",
};

const STATUS_BADGE_CLASSES: Record<ProductStockStatus, string> = {
  disponivel: "bg-price-green/12 text-price-green border-price-green/25",
  esgotado: "bg-cacau/12 text-cacau border-cacau/25",
  revisar: "bg-[#9a7a39]/14 text-[#7c6129] border-[#9a7a39]/30",
  nao_verificado: "bg-sand text-text-light border-cacau/20",
};

function formatShortDate(value: string | null | undefined): string {
  if (!value) return "Nunca conferido";
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return "Data inválida";
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(parsed));
}

function productSourceUrl(product: ProdutoAdmin): string {
  return (product.url_fornecedor || product.fonte_preco || "").trim();
}

function StatusBadge({ status }: { status: ProductStockStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${STATUS_BADGE_CLASSES[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

export function StockMonitorPanel({
  password,
  products,
  onUpdated,
  demonstration = false,
}: {
  password: string;
  products: ProdutoAdmin[];
  onUpdated: () => Promise<void> | void;
  demonstration?: boolean;
}) {
  const [selectedSupplier, setSelectedSupplier] = useState<string>("all");
  const [subTab, setSubTab] = useState<SubTab>("queue");

  // Queue state
  const [queueSearch, setQueueSearch] = useState("");
  const [queueStatusFilter, setQueueStatusFilter] = useState<QueueStatusFilter>("all");
  const [queueSort, setQueueSort] = useState<StockQueueSort>("oldest-checked");
  const [queuePage, setQueuePage] = useState(1);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);

  // URL check state
  const [urlChecking, setUrlChecking] = useState(false);
  const [urlProgress, setUrlProgress] = useState({ checked: 0, total: 0 });
  const [urlResults, setUrlResults] = useState<SupplierUrlCheckResult[]>([]);
  const [selectedUrlSuggestions, setSelectedUrlSuggestions] = useState<Record<string, boolean>>({});
  const [applyingUrlChanges, setApplyingUrlChanges] = useState(false);
  const stopCheckRef = useRef(false);

  // Batch reconciliation state
  const [syncingScraped, setSyncingScraped] = useState(false);
  const [batchMode, setBatchMode] = useState<StockListMode>("mark_out");
  const [missingStatus, setMissingStatus] = useState<"revisar" | "esgotado">("revisar");
  const [batchInput, setBatchInput] = useState("");
  const [batchResult, setBatchResult] = useState<StockListReconciliation | null>(null);
  const [selectedBatchIds, setSelectedBatchIds] = useState<Record<string, boolean>>({});
  const [applyingBatchChanges, setApplyingBatchChanges] = useState(false);

  // Automated robot state
  const [workflowStatus, setWorkflowStatus] = useState<StockSyncWorkflowStatus | null>(null);
  const [loadingWorkflowStatus, setLoadingWorkflowStatus] = useState(false);
  const [syncingAlpoimNow, setSyncingAlpoimNow] = useState(false);
  const [alpoimSyncResult, setAlpoimSyncResult] = useState<AlpoimSyncNowResult | null>(null);
  const [dispatchingRobot, setDispatchingRobot] = useState(false);

  const loadWorkflowStatus = useCallback(async () => {
    setLoadingWorkflowStatus(true);
    try {
      const status = await getStockSyncWorkflowStatus({ data: { password } });
      setWorkflowStatus(status);
    } catch {
      // Keep UI usable even if status lookup fails
    } finally {
      setLoadingWorkflowStatus(false);
    }
  }, [password]);

  useEffect(() => {
    if (!demonstration) {
      void loadWorkflowStatus();
    }
  }, [demonstration, loadWorkflowStatus]);

  const handleSyncAlpoimNow = async () => {
    setSyncingAlpoimNow(true);
    setAlpoimSyncResult(null);
    try {
      const result = await syncAlpoimCatalogNow({ data: { password } });
      setAlpoimSyncResult(result);
      if (result.aborted) {
        toast.error(result.abortReason || "Trava de segurança acionada.");
      } else {
        await onUpdated();
        toast.success(
          `Alpoim sincronizada: ${result.appliedCount} produto(s) atualizado(s) de ${result.crawledCount} lidos.`,
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao sincronizar Alpoim agora.");
    } finally {
      setSyncingAlpoimNow(false);
    }
  };

  const handleTriggerFullRobot = async () => {
    const fallbackUrl =
      workflowStatus?.workflowUrl ??
      "https://github.com/rafapeck10-max/loja/actions/workflows/stock-sync.yml";
    if (!workflowStatus?.canDispatch) {
      window.open(fallbackUrl, "_blank", "noopener,noreferrer");
      toast.info('Clique em "Run workflow" no GitHub para rodar as 3 distribuidoras.');
      return;
    }
    setDispatchingRobot(true);
    try {
      const result = await triggerStockSyncWorkflow({
        data: { password, supplier: "all", dryRun: false },
      });
      if (result.needsToken) {
        window.open(result.workflowUrl, "_blank", "noopener,noreferrer");
        toast.info('Clique em "Run workflow" no GitHub para rodar as 3 distribuidoras.');
      } else if (result.triggered) {
        toast.success("Robô disparado! Acompanhe o progresso no GitHub Actions.");
        setTimeout(() => {
          void loadWorkflowStatus();
        }, 4000);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao disparar o robô completo.");
    } finally {
      setDispatchingRobot(false);
    }
  };

  const productById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  );

  const summaries = useMemo(() => summarizeSupplierStock(products), [products]);

  const selectedSummary = useMemo(
    () => summaries.find((summary) => summary.key === selectedSupplier) ?? summaries[0],
    [summaries, selectedSupplier],
  );

  const scopedProducts = useMemo(() => {
    if (selectedSupplier === "all") return products;
    return products.filter(
      (product) => (product.fornecedor?.trim() || "Sem fornecedor cadastrado") === selectedSupplier,
    );
  }, [products, selectedSupplier]);

  const selectedPortal =
    selectedSupplier === "all" || selectedSupplier === "Sem fornecedor cadastrado"
      ? null
      : resolveSupplierPortalInfo(selectedSupplier);

  const handleSelectSupplier = (key: string) => {
    setSelectedSupplier(key);
    setQueuePage(1);
    setUrlResults([]);
    setSelectedUrlSuggestions({});
    setUrlProgress({ checked: 0, total: 0 });
    setBatchResult(null);
    setSelectedBatchIds({});
  };

  // --- Queue computations ---
  const filteredQueue = useMemo(() => {
    const query = queueSearch.trim().toLocaleLowerCase("pt-BR");
    const filtered = scopedProducts.filter((product) => {
      const status = normalizeStockStatus(product.status_estoque);
      if (queueStatusFilter === "pending_or_stale") {
        const isPendingOrStale =
          status === "nao_verificado" ||
          status === "revisar" ||
          (status !== "esgotado" && isStockCheckStale(product.estoque_atualizado_em));
        if (!isPendingOrStale) return false;
      } else if (queueStatusFilter !== "all" && status !== queueStatusFilter) {
        return false;
      }
      if (!query) return true;
      const haystack =
        `${product.nome} ${product.sku ?? ""} ${product.fornecedor ?? ""}`.toLocaleLowerCase(
          "pt-BR",
        );
      return haystack.includes(query);
    });
    return sortStockQueue(filtered, queueSort);
  }, [scopedProducts, queueSearch, queueStatusFilter, queueSort]);

  const totalQueuePages = Math.max(1, Math.ceil(filteredQueue.length / PAGE_SIZE));
  const safeQueuePage = Math.min(queuePage, totalQueuePages);
  const pageItems = filteredQueue.slice((safeQueuePage - 1) * PAGE_SIZE, safeQueuePage * PAGE_SIZE);

  const applySingleStatus = async (
    productId: string,
    status: ProductStockStatus,
    source = "Fila rápida",
  ) => {
    setBusyRowId(productId);
    try {
      await applyProductStockChanges({
        data: {
          password,
          updates: [{ id: productId, status }],
          source,
        },
      });
      await onUpdated();
      toast.success(`Status atualizado para "${STATUS_LABELS[status]}".`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao atualizar status.");
    } finally {
      setBusyRowId(null);
    }
  };

  // --- URL check computations ---
  const urlCandidates = useMemo(() => {
    const withUrls = scopedProducts.filter((product) => Boolean(productSourceUrl(product)));
    return sortStockQueue(withUrls, "oldest-checked");
  }, [scopedProducts]);

  const suggestedOut = useMemo(
    () => urlResults.filter((result) => result.outcome === "esgotado"),
    [urlResults],
  );
  const suggestedIn = useMemo(
    () => urlResults.filter((result) => result.outcome === "disponivel"),
    [urlResults],
  );
  const manualResults = useMemo(
    () =>
      urlResults.filter(
        (result) =>
          result.outcome === "requires_login" ||
          result.outcome === "manual_portal" ||
          result.outcome === "inconclusive",
      ),
    [urlResults],
  );

  const selectedUrlUpdates = useMemo(() => {
    return urlResults.flatMap((result) => {
      if (result.outcome !== "esgotado" && result.outcome !== "disponivel") return [];
      if (!selectedUrlSuggestions[result.id]) return [];
      return [{ id: result.id, status: result.outcome as ProductStockStatus }];
    });
  }, [urlResults, selectedUrlSuggestions]);

  const runUrlCheck = async (maxItems: number) => {
    const targets = urlCandidates.slice(0, maxItems).map((product) => ({
      id: product.id,
      url: productSourceUrl(product),
    }));
    if (!targets.length) {
      toast.error("Nenhum produto com link cadastrado neste filtro.");
      return;
    }

    stopCheckRef.current = false;
    setUrlChecking(true);
    setUrlResults([]);
    setSelectedUrlSuggestions({});
    setUrlProgress({ checked: 0, total: targets.length });

    const accumulated: SupplierUrlCheckResult[] = [];
    const nextSelected: Record<string, boolean> = {};

    try {
      for (let offset = 0; offset < targets.length; offset += URL_BATCH_SIZE) {
        if (stopCheckRef.current) break;
        const batch = targets.slice(offset, offset + URL_BATCH_SIZE);
        const response = await checkSupplierProductUrls({
          data: { password, items: batch },
        });
        for (const result of response.results) {
          accumulated.push(result);
          if (result.outcome === "esgotado" || result.outcome === "disponivel") {
            const product = productById.get(result.id);
            const currentStatus = normalizeStockStatus(product?.status_estoque);
            if (currentStatus !== result.outcome) {
              nextSelected[result.id] = true;
            }
          }
        }
        setUrlResults([...accumulated]);
        setSelectedUrlSuggestions({ ...nextSelected });
        setUrlProgress({
          checked: Math.min(offset + batch.length, targets.length),
          total: targets.length,
        });
      }
      if (stopCheckRef.current) {
        toast.info(`Verificação interrompida após ${accumulated.length} link(s).`);
      } else {
        toast.success(`${accumulated.length} link(s) verificado(s). Revise as sugestões abaixo.`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao verificar links públicos.");
    } finally {
      setUrlChecking(false);
    }
  };

  const applySelectedUrlUpdates = async () => {
    if (!selectedUrlUpdates.length) return;
    setApplyingUrlChanges(true);
    try {
      const result = await applyProductStockChanges({
        data: {
          password,
          updates: selectedUrlUpdates,
          source: "Monitor de links",
        },
      });
      await onUpdated();
      toast.success(`${result.updated} produto(s) atualizado(s) a partir dos links.`);
      setSelectedUrlSuggestions({});
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao aplicar alterações.");
    } finally {
      setApplyingUrlChanges(false);
    }
  };

  // --- Batch reconciliation ---
  const handleRunScrapedSync = async () => {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        "Aplicar a disponibilidade mais recente de scraped_products nos produtos vinculados de public.produtos?",
      )
    ) {
      return;
    }
    setSyncingScraped(true);
    try {
      const result = await syncScrapedStockToProducts({ data: { password } });
      await onUpdated();
      toast.success(
        `Sincronizado: ${result.disponivelCount} disponíveis e ${result.esgotadoCount} esgotados.`,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao sincronizar raspagem.");
    } finally {
      setSyncingScraped(false);
    }
  };

  const handleBatchFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setBatchInput(text);
      setBatchResult(null);
      setSelectedBatchIds({});
      toast.success(`Arquivo "${file.name}" carregado. Clique em "Analisar lista".`);
    } catch {
      toast.error("Não foi possível ler o arquivo selecionado.");
    } finally {
      event.target.value = "";
    }
  };

  const handleAnalyzeBatch = () => {
    if (!batchInput.trim()) {
      toast.error("Cole uma lista ou carregue um arquivo antes de analisar.");
      return;
    }
    const result = reconcileStockList({
      products: scopedProducts,
      rawInput: batchInput,
      mode: batchMode,
      missingStatus,
    });
    const nextSelected: Record<string, boolean> = {};
    for (const proposal of result.proposedUpdates) {
      nextSelected[proposal.id] = true;
    }
    setBatchResult(result);
    setSelectedBatchIds(nextSelected);
  };

  const selectedBatchUpdates = useMemo(() => {
    if (!batchResult) return [];
    return batchResult.proposedUpdates
      .filter((proposal) => selectedBatchIds[proposal.id])
      .map((proposal) => ({ id: proposal.id, status: proposal.nextStatus }));
  }, [batchResult, selectedBatchIds]);

  const applySelectedBatchUpdates = async () => {
    if (!selectedBatchUpdates.length) return;
    if (
      batchMode === "active_catalog" &&
      selectedSupplier === "all" &&
      typeof window !== "undefined" &&
      !window.confirm(
        'Você está em "Todos os fornecedores". Produtos de outras distribuidoras podem aparecer como ausentes. Deseja aplicar mesmo assim?',
      )
    ) {
      return;
    }
    setApplyingBatchChanges(true);
    try {
      const result = await applyProductStockChanges({
        data: {
          password,
          updates: selectedBatchUpdates,
          source: "Conferência em lote",
        },
      });
      await onUpdated();
      toast.success(`${result.updated} produto(s) atualizado(s) em lote.`);
      setBatchResult(null);
      setSelectedBatchIds({});
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao aplicar conferência em lote.");
    } finally {
      setApplyingBatchChanges(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-deep-green/25 bg-[#f4f7f4] p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="flex items-center gap-2 text-lg font-bold text-deep-green">
                <Bot size={20} aria-hidden="true" />
                Robô Automático de Estoque
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-deep-green/20 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-deep-green">
                <Clock size={12} aria-hidden="true" />
                Todo dia às 06:00
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-deep-green/80">
              Varre as 3 distribuidoras com trava de segurança: marca <strong>Esgotado</strong>{" "}
              direto quando o produto sai de estoque, confirma <strong>Disponível</strong> e coloca
              em <strong>Revisar</strong> o que sumir do catálogo.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncingAlpoimNow || demonstration}
              onClick={handleSyncAlpoimNow}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-deep-green px-3.5 text-xs font-bold text-sand hover:opacity-90 disabled:opacity-45"
            >
              <RefreshCw
                size={14}
                className={syncingAlpoimNow ? "animate-spin" : ""}
                aria-hidden="true"
              />
              {syncingAlpoimNow
                ? "Sincronizando Alpoim..."
                : "Sincronizar Alpoim agora (catálogo inteiro)"}
            </button>

            <button
              type="button"
              disabled={dispatchingRobot}
              onClick={handleTriggerFullRobot}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-deep-green bg-white px-3.5 text-xs font-bold text-deep-green hover:bg-deep-green hover:text-sand disabled:opacity-45"
            >
              <Play size={14} aria-hidden="true" />
              {dispatchingRobot ? "Disparando..." : "Rodar robô completo (3 distribuidoras)"}
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cacau/15 bg-white px-3 py-2 text-xs text-text-light">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-deep-green">Última execução (GitHub Actions):</span>
            {workflowStatus?.latestRun ? (
              <a
                href={workflowStatus.latestRun.htmlUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-deep-green underline hover:opacity-80"
              >
                {workflowStatus.latestRun.conclusion === "success"
                  ? "Concluída com sucesso"
                  : workflowStatus.latestRun.conclusion === "failure"
                    ? "Falhou"
                    : workflowStatus.latestRun.status === "in_progress"
                      ? "Em andamento"
                      : workflowStatus.latestRun.conclusion || workflowStatus.latestRun.status}
                {" • "}
                {formatShortDate(workflowStatus.latestRun.createdAt)}
                <ExternalLink size={11} aria-hidden="true" />
              </a>
            ) : (
              <span>
                {loadingWorkflowStatus
                  ? "Consultando status..."
                  : "Nenhuma execução registrada ainda."}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={loadingWorkflowStatus || demonstration}
            onClick={() => void loadWorkflowStatus()}
            className="inline-flex items-center gap-1 rounded-md border border-cacau/20 px-2 py-1 text-[11px] font-semibold text-deep-green hover:bg-sand disabled:opacity-45"
          >
            <RefreshCw
              size={11}
              className={loadingWorkflowStatus ? "animate-spin" : ""}
              aria-hidden="true"
            />
            Atualizar status
          </button>
        </div>

        {alpoimSyncResult && (
          <div
            className={`mt-3 rounded-lg border p-3 text-xs ${
              alpoimSyncResult.aborted
                ? "border-cacau/35 bg-cacau/10 text-cacau"
                : "border-price-green/30 bg-white text-deep-green"
            }`}
          >
            {alpoimSyncResult.aborted ? (
              <div className="flex items-start gap-2 font-semibold">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{alpoimSyncResult.abortReason}</span>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="font-bold text-price-green">
                  Alpoim concluída: {alpoimSyncResult.crawledCount} produto(s) lido(s) em{" "}
                  {alpoimSyncResult.pagesFetched} página(s) • {alpoimSyncResult.matchedCount}/
                  {alpoimSyncResult.storeCount} correspondidos (
                  {Math.round(alpoimSyncResult.matchRate * 100)}%)
                </div>
                <div className="text-text-light">
                  Aplicados: <strong>{alpoimSyncResult.appliedCount}</strong> (
                  {alpoimSyncResult.counts.toDisponivel} disponível •{" "}
                  {alpoimSyncResult.counts.toEsgotado} esgotado •{" "}
                  {alpoimSyncResult.counts.toRevisar} revisar • {alpoimSyncResult.counts.unchanged}{" "}
                  sem mudança)
                </div>
              </div>
            )}
          </div>
        )}

        <details className="mt-3 rounded-lg border border-cacau/15 bg-white p-3 text-xs">
          <summary className="flex cursor-pointer items-center gap-1.5 font-bold text-deep-green">
            <Settings2 size={14} aria-hidden="true" />
            Configuração única do robô (GitHub Secrets)
          </summary>
          <div className="mt-2 space-y-2 text-text-light">
            <p>
              Para o robô automático rodar todo dia às 06:00 nas 3 distribuidoras (Alpoim, Tropical
              e SR Móveis), cadastre uma única vez estes secrets no GitHub:
            </p>
            <ul className="grid gap-1 sm:grid-cols-2">
              <li>
                <code className="rounded bg-sand px-1.5 py-0.5 text-[11px] font-semibold text-deep-green">
                  MOBI_ADMIN_PASSWORD
                </code>
              </li>
              <li>
                <code className="rounded bg-sand px-1.5 py-0.5 text-[11px] font-semibold text-deep-green">
                  SR_MOVEIS_USER
                </code>
              </li>
              <li>
                <code className="rounded bg-sand px-1.5 py-0.5 text-[11px] font-semibold text-deep-green">
                  SR_MOVEIS_PASS
                </code>
              </li>
            </ul>
            <p>
              Alternativa opcional: em vez de{" "}
              <code className="rounded bg-sand px-1 py-0.5 text-[11px] font-semibold text-deep-green">
                MOBI_ADMIN_PASSWORD
              </code>
              , você pode usar{" "}
              <code className="rounded bg-sand px-1 py-0.5 text-[11px] font-semibold text-deep-green">
                SUPABASE_URL
              </code>{" "}
              e{" "}
              <code className="rounded bg-sand px-1 py-0.5 text-[11px] font-semibold text-deep-green">
                SUPABASE_SERVICE_ROLE_KEY
              </code>
              .
            </p>
            <p>
              Opcional: defina{" "}
              <code className="rounded bg-sand px-1 py-0.5 text-[11px] font-semibold text-deep-green">
                GITHUB_STOCK_SYNC_TOKEN
              </code>{" "}
              na Vercel (token com permissão <em>Actions: Read and write</em>) para disparar o robô
              completo direto daqui.
            </p>
            <a
              href={
                workflowStatus?.secretsUrl ??
                "https://github.com/rafapeck10-max/loja/settings/secrets/actions"
              }
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-deep-green bg-white px-3 text-[11px] font-bold text-deep-green no-underline hover:bg-deep-green hover:text-sand"
            >
              Abrir GitHub Secrets <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>
        </details>
      </section>

      <section className="rounded-xl border border-cacau/15 bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-bold text-deep-green">
              <ClipboardCheck size={20} aria-hidden="true" />
              Central de Estoque
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-text-light">
              Acompanhe o estoque das distribuidoras, confira links públicos ou cole listas de
              falta/catálogo. Produtos marcados como <strong>Esgotado</strong> somem das categorias
              e buscas automaticamente, mantendo o link do produto ativo no Google.
            </p>
          </div>
          {demonstration && (
            <span className="shrink-0 rounded-full bg-sand px-3 py-1 text-[11px] font-semibold text-cacau">
              Modo demonstração
            </span>
          )}
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {summaries.map((summary) => {
            const isSelected = summary.key === selectedSupplier;
            return (
              <div
                key={summary.key}
                role="button"
                tabIndex={0}
                onClick={() => handleSelectSupplier(summary.key)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    handleSelectSupplier(summary.key);
                  }
                }}
                aria-pressed={isSelected}
                className={`cursor-pointer rounded-xl border p-3.5 text-left transition ${
                  isSelected
                    ? "border-deep-green bg-[#f4f7f4] ring-1 ring-deep-green/30"
                    : "border-cacau/15 bg-white hover:border-cacau/35"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-deep-green">
                      {summary.label}
                    </div>
                    <div className="mt-0.5 text-[11px] text-text-light">
                      {summary.total} produto(s) • {summary.withUrl} com link
                    </div>
                  </div>
                  {summary.portal && (
                    <a
                      href={summary.portal.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(event) => event.stopPropagation()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-cacau/20 bg-white px-2 py-1 text-[11px] font-semibold text-deep-green no-underline hover:bg-sand"
                    >
                      Abrir portal <ExternalLink size={11} aria-hidden="true" />
                    </a>
                  )}
                </div>

                <div className="mt-3 grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
                  <span className="font-semibold text-price-green">
                    Disponíveis: {summary.disponivel}
                  </span>
                  <span className="font-semibold text-cacau">Esgotados: {summary.esgotado}</span>
                  <span className="text-[#7c6129]">Revisar: {summary.revisar}</span>
                  <span className="text-text-light">Sem checar/&gt;14d: {summary.stale}</span>
                </div>
              </div>
            );
          })}
        </div>

        {selectedPortal && (
          <div className="mt-4 flex flex-col gap-2 rounded-lg border border-cacau/15 bg-[#faf7f1] p-3 text-xs text-deep-green sm:flex-row sm:items-center sm:justify-between">
            <span>
              <strong>{selectedSupplier}:</strong> {selectedPortal.note}
            </span>
            <a
              href={selectedPortal.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-deep-green bg-white px-3 text-xs font-bold text-deep-green no-underline hover:bg-deep-green hover:text-sand"
            >
              Abrir portal no navegador <ExternalLink size={13} aria-hidden="true" />
            </a>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-cacau/15 bg-white p-4 sm:p-5">
        <div
          className="flex flex-wrap gap-2 border-b border-cacau/15 pb-3"
          role="tablist"
          aria-label="Modos de conferência de estoque"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "queue"}
            onClick={() => setSubTab("queue")}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-bold transition ${
              subTab === "queue"
                ? "border-deep-green bg-deep-green text-sand"
                : "border-cacau/20 bg-white text-deep-green hover:bg-sand"
            }`}
          >
            <ListChecks size={15} aria-hidden="true" />
            Fila rápida (1 clique)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "url-check"}
            onClick={() => setSubTab("url-check")}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-bold transition ${
              subTab === "url-check"
                ? "border-deep-green bg-deep-green text-sand"
                : "border-cacau/20 bg-white text-deep-green hover:bg-sand"
            }`}
          >
            <Link2 size={15} aria-hidden="true" />
            Verificar links públicos ({selectedSummary?.withUrl ?? 0})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "batch"}
            onClick={() => setSubTab("batch")}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-bold transition ${
              subTab === "batch"
                ? "border-deep-green bg-deep-green text-sand"
                : "border-cacau/20 bg-white text-deep-green hover:bg-sand"
            }`}
          >
            <FileUp size={15} aria-hidden="true" />
            Conferência em lote (Lista / Arquivo)
          </button>
        </div>

        {/* SUB-TAB 1: QUICK QUEUE */}
        {subTab === "queue" && (
          <div className="mt-4 space-y-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="relative min-w-0 flex-1 lg:max-w-sm">
                <Search
                  size={15}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-light"
                />
                <input
                  type="search"
                  value={queueSearch}
                  onChange={(event) => {
                    setQueueSearch(event.target.value);
                    setQueuePage(1);
                  }}
                  placeholder="Buscar por nome, SKU ou fornecedor"
                  className="min-h-11 w-full rounded-lg border border-cacau/20 bg-white pl-9 pr-3 text-sm text-deep-green focus:border-deep-green focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-text-light">
                <span>Ordenar:</span>
                <select
                  value={queueSort}
                  onChange={(event) => {
                    setQueueSort(event.target.value as StockQueueSort);
                    setQueuePage(1);
                  }}
                  className="min-h-11 rounded-lg border border-cacau/20 bg-white px-3 text-xs font-semibold text-deep-green focus:border-deep-green focus:outline-none"
                >
                  <option value="oldest-checked">Mais tempo sem conferir</option>
                  <option value="best-sellers">Mais vendidos (30d)</option>
                  <option value="needs-review">Prioridade de revisão</option>
                  <option value="name">Nome (A–Z)</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["all", "Todos"],
                  ["pending_or_stale", "Pendentes / >14d"],
                  ["revisar", "Em revisão"],
                  ["disponivel", "Disponíveis"],
                  ["esgotado", "Esgotados"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setQueueStatusFilter(value);
                    setQueuePage(1);
                  }}
                  className={`min-h-9 rounded-full border px-3 text-xs font-semibold transition ${
                    queueStatusFilter === value
                      ? "border-deep-green bg-deep-green text-sand"
                      : "border-cacau/20 bg-white text-deep-green hover:bg-sand"
                  }`}
                >
                  {label}
                </button>
              ))}
              <span className="ml-auto self-center text-xs text-text-light">
                {filteredQueue.length} item(ns)
              </span>
            </div>

            {!pageItems.length ? (
              <div className="rounded-lg border border-dashed border-cacau/25 bg-[#faf7f1] p-8 text-center text-sm text-text-light">
                Nenhum produto encontrado com os filtros atuais.
              </div>
            ) : (
              <div className="divide-y divide-cacau/12 rounded-xl border border-cacau/15">
                {pageItems.map((product) => {
                  const status = normalizeStockStatus(product.status_estoque);
                  const stale =
                    status !== "esgotado" && isStockCheckStale(product.estoque_atualizado_em);
                  const link =
                    productSourceUrl(product) ||
                    resolveSupplierPortalInfo(product.fornecedor)?.url ||
                    "";
                  const isBusy = busyRowId === product.id;

                  return (
                    <div
                      key={product.id}
                      className="flex flex-col gap-3 p-3.5 lg:flex-row lg:items-center lg:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <ProductIdentity product={product}>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-text-light">
                            {product.sku && (
                              <span className="rounded bg-sand px-1.5 py-0.5 font-semibold text-deep-green">
                                SKU: {product.sku}
                              </span>
                            )}
                            <span>{product.fornecedor?.trim() || "Sem fornecedor"}</span>
                            <span>•</span>
                            <span>{formatShortDate(product.estoque_atualizado_em)}</span>
                            {product.estoque_fonte && <span>({product.estoque_fonte})</span>}
                            {stale && (
                              <span className="rounded-full bg-[#9a7a39]/14 px-2 py-0.5 font-semibold text-[#7c6129]">
                                Desatualizado
                              </span>
                            )}
                          </div>
                        </ProductIdentity>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={status} />
                        {link && (
                          <a
                            href={link}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-cacau/20 bg-white px-2.5 text-xs font-semibold text-deep-green no-underline hover:bg-sand"
                          >
                            Abrir link <ExternalLink size={12} aria-hidden="true" />
                          </a>
                        )}
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy || status === "disponivel"}
                            onClick={() => applySingleStatus(product.id, "disponivel")}
                            className="min-h-9 rounded-lg border border-price-green/35 bg-white px-2.5 text-xs font-bold text-price-green hover:bg-price-green hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            Disponível
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || status === "esgotado"}
                            onClick={() => applySingleStatus(product.id, "esgotado")}
                            className="min-h-9 rounded-lg border border-cacau/35 bg-white px-2.5 text-xs font-bold text-cacau hover:bg-cacau hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            Esgotado
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || status === "revisar"}
                            onClick={() => applySingleStatus(product.id, "revisar")}
                            className="min-h-9 rounded-lg border border-[#9a7a39]/40 bg-white px-2.5 text-xs font-bold text-[#7c6129] hover:bg-[#9a7a39] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            Revisar
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {totalQueuePages > 1 && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs text-text-light">
                  Página {safeQueuePage} de {totalQueuePages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={safeQueuePage <= 1}
                    onClick={() => setQueuePage((prev) => Math.max(1, prev - 1))}
                    className="min-h-10 rounded-lg border border-cacau/20 bg-white px-3 text-xs font-bold text-deep-green hover:bg-sand disabled:opacity-45"
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    disabled={safeQueuePage >= totalQueuePages}
                    onClick={() => setQueuePage((prev) => Math.min(totalQueuePages, prev + 1))}
                    className="min-h-10 rounded-lg border border-cacau/20 bg-white px-3 text-xs font-bold text-deep-green hover:bg-sand disabled:opacity-45"
                  >
                    Próxima
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* SUB-TAB 2: PUBLIC URL CHECK */}
        {subTab === "url-check" && (
          <div className="mt-4 space-y-4">
            <div className="flex flex-col gap-3 rounded-lg border border-cacau/15 bg-[#faf7f1] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs text-deep-green">
                <strong>{urlCandidates.length}</strong> produto(s) com link cadastrado em{" "}
                <strong>{selectedSummary?.label}</strong>. Os links mais antigos sem conferência são
                verificados primeiro, sem alterar o banco até você confirmar.
              </div>
              <div className="flex flex-wrap gap-2">
                {urlChecking ? (
                  <button
                    type="button"
                    onClick={() => {
                      stopCheckRef.current = true;
                    }}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-cacau bg-white px-3.5 text-xs font-bold text-cacau hover:bg-cacau hover:text-white"
                  >
                    <Square size={13} aria-hidden="true" /> Parar
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={!urlCandidates.length}
                      onClick={() => runUrlCheck(20)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-deep-green px-3.5 text-xs font-bold text-sand hover:opacity-90 disabled:opacity-45"
                    >
                      <RefreshCw size={14} aria-hidden="true" /> Verificar próximos 20 links
                    </button>
                    <button
                      type="button"
                      disabled={!urlCandidates.length}
                      onClick={() => runUrlCheck(100)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-deep-green bg-white px-3.5 text-xs font-bold text-deep-green hover:bg-deep-green hover:text-sand disabled:opacity-45"
                    >
                      Verificar até 100 links
                    </button>
                  </>
                )}
              </div>
            </div>

            {selectedPortal &&
              (selectedPortal.mode === "glide" || selectedPortal.mode === "login_portal") && (
                <div className="flex flex-col gap-3 rounded-lg border border-[#9a7a39]/35 bg-[#fbf6ea] p-3.5 text-xs text-[#695221] sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-2">
                    <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>
                      {selectedPortal.mode === "glide"
                        ? "Este catálogo usa Glide (aplicativo carregado no navegador), por isso o servidor não consegue ler a disponibilidade diretamente do link."
                        : "Este portal exige login no seu navegador, por isso o servidor não acessa páginas protegidas automaticamente."}{" "}
                      Para atualizar rápido, use a Conferência em lote ou a Fila rápida.
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setSubTab("batch")}
                      className="min-h-9 rounded-lg border border-[#7c6129]/40 bg-white px-3 font-bold text-[#695221] hover:bg-[#7c6129] hover:text-white"
                    >
                      Ir para Lote
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubTab("queue")}
                      className="min-h-9 rounded-lg border border-[#7c6129]/40 bg-white px-3 font-bold text-[#695221] hover:bg-[#7c6129] hover:text-white"
                    >
                      Ir para Fila rápida
                    </button>
                  </div>
                </div>
              )}

            {(urlChecking || urlProgress.total > 0) && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-deep-green">
                  <span>{urlChecking ? "Verificando links..." : "Verificação concluída"}</span>
                  <span>
                    {urlProgress.checked} / {urlProgress.total}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-sand">
                  <div
                    className="h-full bg-deep-green transition-all"
                    style={{
                      width: `${urlProgress.total ? (urlProgress.checked / urlProgress.total) * 100 : 0}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {urlResults.length > 0 && (
              <div className="space-y-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap gap-3 text-xs font-semibold">
                    <span className="text-cacau">Sugeridos Esgotado: {suggestedOut.length}</span>
                    <span className="text-price-green">
                      Sugeridos Disponível: {suggestedIn.length}
                    </span>
                    <span className="text-[#7c6129]">
                      Manual / Login / Inconclusivo: {manualResults.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={!selectedUrlUpdates.length || applyingUrlChanges}
                    onClick={applySelectedUrlUpdates}
                    className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-deep-green px-4 text-xs font-bold text-sand hover:opacity-90 disabled:opacity-45"
                  >
                    <CheckCircle2 size={14} aria-hidden="true" />
                    {applyingUrlChanges
                      ? "Aplicando..."
                      : `Aplicar selecionados (${selectedUrlUpdates.length})`}
                  </button>
                </div>

                {[
                  {
                    title: "Sugeridos Esgotado",
                    items: suggestedOut,
                    accent: "text-cacau border-cacau/20 bg-cacau/5",
                  },
                  {
                    title: "Sugeridos Disponível",
                    items: suggestedIn,
                    accent: "text-price-green border-price-green/20 bg-price-green/5",
                  },
                ].map((group) =>
                  group.items.length ? (
                    <div key={group.title} className="space-y-2">
                      <h3
                        className={`rounded-lg border px-3 py-2 text-xs font-bold ${group.accent}`}
                      >
                        {group.title} ({group.items.length})
                      </h3>
                      <div className="divide-y divide-cacau/12 rounded-xl border border-cacau/15">
                        {group.items.map((result) => {
                          const product = productById.get(result.id);
                          const currentStatus = normalizeStockStatus(product?.status_estoque);
                          const suggested = result.outcome as ProductStockStatus;
                          return (
                            <label
                              key={result.id}
                              className="flex cursor-pointer flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="flex min-w-0 items-start gap-3">
                                <input
                                  type="checkbox"
                                  className="mt-1 h-4 w-4 accent-deep-green"
                                  checked={Boolean(selectedUrlSuggestions[result.id])}
                                  onChange={(event) =>
                                    setSelectedUrlSuggestions((prev) => ({
                                      ...prev,
                                      [result.id]: event.target.checked,
                                    }))
                                  }
                                />
                                <div className="min-w-0">
                                  <ProductIdentity product={product} fallbackName={result.id}>
                                    <div className="mt-0.5 text-[11px] text-text-light">
                                      {result.reason}
                                      {result.httpStatus ? ` • HTTP ${result.httpStatus}` : ""}
                                    </div>
                                  </ProductIdentity>
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 pl-7 sm:pl-0">
                                <StatusBadge status={currentStatus} />
                                <span className="text-xs text-text-light">→</span>
                                <StatusBadge status={suggested} />
                                <a
                                  href={result.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={(event) => event.stopPropagation()}
                                  className="inline-flex min-h-8 items-center gap-1 rounded-md border border-cacau/20 px-2 text-[11px] font-semibold text-deep-green no-underline hover:bg-sand"
                                >
                                  Abrir <ExternalLink size={11} aria-hidden="true" />
                                </a>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ) : null,
                )}

                {manualResults.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="rounded-lg border border-[#9a7a39]/25 bg-[#fbf6ea] px-3 py-2 text-xs font-bold text-[#7c6129]">
                      Requer login / Catálogo Glide / Inconclusivo ({manualResults.length})
                    </h3>
                    <div className="divide-y divide-cacau/12 rounded-xl border border-cacau/15">
                      {manualResults.map((result) => {
                        const product = productById.get(result.id);
                        const currentStatus = normalizeStockStatus(product?.status_estoque);
                        const isBusy = busyRowId === result.id;
                        return (
                          <div
                            key={result.id}
                            className="flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:justify-between"
                          >
                            <div className="min-w-0">
                              <ProductIdentity product={product} fallbackName={result.id}>
                                <div className="mt-0.5 text-[11px] text-text-light">
                                  {result.reason}
                                  {result.httpStatus ? ` • HTTP ${result.httpStatus}` : ""}
                                </div>
                              </ProductIdentity>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <StatusBadge status={currentStatus} />
                              <a
                                href={result.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-cacau/20 bg-white px-2.5 text-xs font-semibold text-deep-green no-underline hover:bg-sand"
                              >
                                Abrir link <ExternalLink size={12} aria-hidden="true" />
                              </a>
                              <button
                                type="button"
                                disabled={isBusy || currentStatus === "disponivel"}
                                onClick={() =>
                                  applySingleStatus(result.id, "disponivel", "Monitor de links")
                                }
                                className="min-h-9 rounded-lg border border-price-green/35 bg-white px-2.5 text-xs font-bold text-price-green hover:bg-price-green hover:text-white disabled:opacity-45"
                              >
                                Disponível
                              </button>
                              <button
                                type="button"
                                disabled={isBusy || currentStatus === "esgotado"}
                                onClick={() =>
                                  applySingleStatus(result.id, "esgotado", "Monitor de links")
                                }
                                className="min-h-9 rounded-lg border border-cacau/35 bg-white px-2.5 text-xs font-bold text-cacau hover:bg-cacau hover:text-white disabled:opacity-45"
                              >
                                Esgotado
                              </button>
                              <button
                                type="button"
                                disabled={isBusy || currentStatus === "revisar"}
                                onClick={() =>
                                  applySingleStatus(result.id, "revisar", "Monitor de links")
                                }
                                className="min-h-9 rounded-lg border border-[#9a7a39]/40 bg-white px-2.5 text-xs font-bold text-[#7c6129] hover:bg-[#9a7a39] hover:text-white disabled:opacity-45"
                              >
                                Revisar
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* SUB-TAB 3: BATCH RECONCILIATION */}
        {subTab === "batch" && (
          <div className="mt-4 space-y-5">
            <div className="flex flex-col gap-3 rounded-lg border border-cacau/15 bg-[#faf7f1] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs text-deep-green">
                <div className="font-bold">Sincronização rápida da raspagem vinculada</div>
                <p className="mt-0.5 text-text-light">
                  Importa automaticamente o último status registrado em{" "}
                  <code className="rounded bg-sand px-1 py-0.5 text-[11px]">scraped_products</code>{" "}
                  (ideal para catálogos como Tropical Móveis já vinculados).
                </p>
              </div>
              <button
                type="button"
                disabled={syncingScraped}
                onClick={handleRunScrapedSync}
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-deep-green bg-white px-3.5 text-xs font-bold text-deep-green hover:bg-deep-green hover:text-sand disabled:opacity-45"
              >
                <RefreshCw
                  size={14}
                  className={syncingScraped ? "animate-spin" : ""}
                  aria-hidden="true"
                />
                {syncingScraped ? "Sincronizando..." : "Sincronizar raspagem vinculada"}
              </button>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBatchMode("mark_out");
                    setBatchResult(null);
                  }}
                  className={`min-h-10 rounded-lg border px-3.5 text-xs font-bold transition ${
                    batchMode === "mark_out"
                      ? "border-deep-green bg-deep-green text-sand"
                      : "border-cacau/20 bg-white text-deep-green hover:bg-sand"
                  }`}
                >
                  Lista do que ACABOU
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBatchMode("active_catalog");
                    setBatchResult(null);
                  }}
                  className={`min-h-10 rounded-lg border px-3.5 text-xs font-bold transition ${
                    batchMode === "active_catalog"
                      ? "border-deep-green bg-deep-green text-sand"
                      : "border-cacau/20 bg-white text-deep-green hover:bg-sand"
                  }`}
                >
                  Lista do que TEM em estoque
                </button>

                {batchMode === "active_catalog" && (
                  <label className="ml-auto flex items-center gap-2 text-xs font-semibold text-text-light">
                    <span>Ausentes viram:</span>
                    <select
                      value={missingStatus}
                      onChange={(event) => {
                        setMissingStatus(event.target.value as "revisar" | "esgotado");
                        setBatchResult(null);
                      }}
                      className="min-h-10 rounded-lg border border-cacau/20 bg-white px-2.5 text-xs font-semibold text-deep-green"
                    >
                      <option value="revisar">Em revisão</option>
                      <option value="esgotado">Esgotado</option>
                    </select>
                  </label>
                )}
              </div>

              {batchMode === "active_catalog" && selectedSupplier === "all" && (
                <div className="flex items-start gap-2 rounded-lg border border-[#9a7a39]/40 bg-[#fbf6ea] p-3 text-xs text-[#695221]">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>
                    Você está com <strong>Todos os fornecedores</strong> selecionado. Para conferir
                    uma lista de catálogo ativo sem marcar produtos de outras distribuidoras como
                    ausentes, clique no card da distribuidora específica lá em cima antes de
                    aplicar.
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-text-light">
                  Aceita SKUs, referências, nomes, links ou arquivos CSV / TSV / JSON / JSONL.
                </span>
                <label className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border border-cacau/25 bg-white px-3 text-xs font-bold text-deep-green hover:bg-sand">
                  <FileUp size={14} aria-hidden="true" />
                  Carregar arquivo
                  <input
                    type="file"
                    accept=".txt,.csv,.tsv,.json,.jsonl"
                    className="sr-only"
                    onChange={handleBatchFile}
                  />
                </label>
              </div>

              <textarea
                rows={7}
                value={batchInput}
                onChange={(event) => setBatchInput(event.target.value)}
                placeholder={
                  batchMode === "mark_out"
                    ? "Exemplo (1 por linha):\nSR-1024\nSofá Retrátil Bari 2,30m\nhttps://alpoimdistribuidora.com.br/produto/..."
                    : "Exemplo CSV ou lista:\nsku;nome;status\nSR-1024;Sofá Bari;disponivel\nAL-55;Mesa Helena;esgotado"
                }
                className="w-full rounded-xl border border-cacau/20 bg-white p-3 font-mono text-xs text-deep-green focus:border-deep-green focus:outline-none"
              />

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleAnalyzeBatch}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-deep-green px-4 text-xs font-bold text-sand hover:opacity-90"
                >
                  <ClipboardCheck size={14} aria-hidden="true" />
                  Analisar lista
                </button>
                {batchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setBatchInput("");
                      setBatchResult(null);
                      setSelectedBatchIds({});
                    }}
                    className="min-h-11 rounded-lg border border-cacau/20 bg-white px-3.5 text-xs font-bold text-deep-green hover:bg-sand"
                  >
                    Limpar
                  </button>
                )}
              </div>
            </div>

            {batchResult && (
              <div className="space-y-4 border-t border-cacau/15 pt-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border border-cacau/15 bg-[#faf7f1] p-3">
                    <div className="text-[11px] font-semibold text-text-light">Reconhecidos</div>
                    <div className="mt-1 text-xl font-bold text-deep-green">
                      {batchResult.matchedIds.length}
                    </div>
                  </div>
                  <div className="rounded-lg border border-cacau/15 bg-[#faf7f1] p-3">
                    <div className="text-[11px] font-semibold text-text-light">
                      Alterações propostas
                    </div>
                    <div className="mt-1 text-xl font-bold text-price-green">
                      {batchResult.proposedUpdates.length}
                    </div>
                  </div>
                  <div className="rounded-lg border border-cacau/15 bg-[#faf7f1] p-3">
                    <div className="text-[11px] font-semibold text-text-light">Ausentes</div>
                    <div className="mt-1 text-xl font-bold text-[#7c6129]">
                      {batchResult.missingIds.length}
                    </div>
                  </div>
                  <div className="rounded-lg border border-cacau/15 bg-[#faf7f1] p-3">
                    <div className="text-[11px] font-semibold text-text-light">
                      Não reconhecidos
                    </div>
                    <div className="mt-1 text-xl font-bold text-cacau">
                      {batchResult.unmatchedEntries.length}
                    </div>
                  </div>
                </div>

                {batchResult.proposedUpdates.length > 0 ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-deep-green">
                        Prévia das alterações (Antes → Depois)
                      </h3>
                      <button
                        type="button"
                        disabled={!selectedBatchUpdates.length || applyingBatchChanges}
                        onClick={applySelectedBatchUpdates}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-deep-green px-4 text-xs font-bold text-sand hover:opacity-90 disabled:opacity-45"
                      >
                        <CheckCircle2 size={14} aria-hidden="true" />
                        {applyingBatchChanges
                          ? "Aplicando..."
                          : `Aplicar alterações (${selectedBatchUpdates.length})`}
                      </button>
                    </div>
                    <div className="divide-y divide-cacau/12 rounded-xl border border-cacau/15">
                      {batchResult.proposedUpdates.map((proposal) => {
                        const product = productById.get(proposal.id);
                        return (
                          <label
                            key={proposal.id}
                            className="flex cursor-pointer flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="flex min-w-0 items-start gap-3">
                              <input
                                type="checkbox"
                                className="mt-1 h-4 w-4 accent-deep-green"
                                checked={Boolean(selectedBatchIds[proposal.id])}
                                onChange={(event) =>
                                  setSelectedBatchIds((prev) => ({
                                    ...prev,
                                    [proposal.id]: event.target.checked,
                                  }))
                                }
                              />
                              <div className="min-w-0">
                                <ProductIdentity product={product} fallbackName={proposal.id}>
                                  <div className="mt-0.5 text-[11px] text-text-light">
                                    {proposal.reason}
                                  </div>
                                </ProductIdentity>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 pl-7 sm:pl-0">
                              <StatusBadge status={proposal.currentStatus} />
                              <span className="text-xs text-text-light">→</span>
                              <StatusBadge status={proposal.nextStatus} />
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg border border-cacau/15 bg-[#faf7f1] p-4 text-xs text-text-light">
                    Nenhuma alteração de status necessária para os itens analisados.
                  </div>
                )}

                {batchResult.unmatchedEntries.length > 0 && (
                  <details className="rounded-lg border border-cacau/15 bg-white p-3 text-xs">
                    <summary className="cursor-pointer font-bold text-cacau">
                      Linhas não reconhecidas ({batchResult.unmatchedEntries.length})
                    </summary>
                    <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto pl-4 font-mono text-[11px] text-text-light">
                      {batchResult.unmatchedEntries.map((entry, idx) => (
                        <li key={`${entry}-${idx}`}>{entry}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
