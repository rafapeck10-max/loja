import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, MapPin, XCircle } from "lucide-react";
import { WHATSAPP_URL } from "@/lib/constants";
import { trackCheckCep, trackSelectDeliveryCity, trackWhatsAppClick } from "@/lib/analytics";
import {
  formatCep,
  lookupCepWithCoverage,
  normalizeCepDigits,
  readSavedCep,
  saveLastCep,
  type CepCoverageResult,
} from "@/lib/delivery-coverage";

const QUICK_REGIONAL_CITIES = [
  { id: "nova-iguacu", label: "Nova Iguaçu", note: "CEP 26000–26099 e 26200–26299" },
  { id: "mesquita", label: "Mesquita", note: "CEP 26550–26599" },
  { id: "nilopolis", label: "Nilópolis", note: "CEP 26500–26549" },
  { id: "sao-joao-de-meriti", label: "São João de Meriti", note: "CEP 25500–25599" },
  { id: "duque-de-caxias", label: "Duque de Caxias", note: "CEP 25000–25499" },
  { id: "queimados", label: "Queimados", note: "CEP 26300–26399" },
  {
    id: "zona-oeste-rj",
    label: "Campo Grande / Jacarepaguá",
    note: "Faixas atendidas do Rio",
  },
] as const;

type QuickRegionalCity = (typeof QUICK_REGIONAL_CITIES)[number];

function formatShortLocation(result: CepCoverageResult): string {
  const bairro = result.address?.bairro?.trim();
  const localidade = result.address?.localidade?.trim();
  if (bairro && localidade) return `${bairro}, ${localidade}`;
  const cityUf = [localidade, result.address?.uf?.trim()].filter(Boolean).join(" - ");
  return bairro || cityUf || result.regionLabel || result.cep;
}

export function HomeCepBar() {
  const [cepInput, setCepInput] = useState("");
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<CepCoverageResult | null>(null);
  const [selectedCity, setSelectedCity] = useState<QuickRegionalCity | null>(null);

  useEffect(() => {
    const saved = readSavedCep();
    if (!saved) return;
    setCepInput(formatCep(saved));
    const digits = normalizeCepDigits(saved);
    if (digits.length !== 8) return;
    let active = true;
    setLoading(true);
    void lookupCepWithCoverage(digits)
      .then((resolved) => {
        if (!active) return;
        setSelectedCity(null);
        setResult(resolved);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const runLookup = async (raw: string) => {
    const digits = normalizeCepDigits(raw);
    setLoading(true);
    setSelectedCity(null);
    try {
      const next = await lookupCepWithCoverage(raw);
      setResult(next);
      if (digits.length === 8 && next.status !== "invalid" && next.status !== "not_found") {
        saveLastCep(digits);
        setEditing(false);
      }
      trackCheckCep({
        status: next.status,
        cep: next.cep,
        city: next.address?.localidade,
        uf: next.address?.uf,
      });
    } finally {
      setLoading(false);
    }
  };

  const showResultBar =
    result && !editing && result.status !== "invalid" && result.status !== "not_found";
  const showCityBar = selectedCity && !editing && !showResultBar;

  return (
    <section
      className="mobi-home-cep-wrap mobi-wrap"
      aria-label="Verificar frete grátis em Nova Iguaçu e região"
    >
      {showResultBar ? (
        <div
          role="status"
          className={`mobi-home-cep-status ${
            result.status === "eligible"
              ? "is-eligible"
              : result.status === "excluded_belford_roxo"
                ? "is-excluded"
                : "is-out"
          }`}
        >
          <div className="mobi-home-cep-status-main">
            <span className="mobi-home-cep-status-icon" aria-hidden="true">
              {result.status === "eligible" ? (
                <CheckCircle2 size={16} />
              ) : result.status === "excluded_belford_roxo" ? (
                <XCircle size={16} />
              ) : (
                <AlertTriangle size={16} />
              )}
            </span>
            <div className="mobi-home-cep-status-copy">
              {result.status === "eligible" ? (
                <>
                  <p className="mobi-home-cep-status-title">
                    <strong>Frete grátis</strong> · {formatShortLocation(result)}
                  </p>
                  <p className="mobi-home-cep-status-sub">
                    Entrega em {result.deadlineLabel ?? "até 7 dias úteis"}
                  </p>
                </>
              ) : result.status === "excluded_belford_roxo" ? (
                <>
                  <p className="mobi-home-cep-status-title">
                    <strong>Sem entrega em Belford Roxo</strong> ({result.cep})
                  </p>
                  <p className="mobi-home-cep-status-sub">Consulte outro endereço no WhatsApp.</p>
                </>
              ) : (
                <>
                  <p className="mobi-home-cep-status-title">
                    <strong>CEP {result.cep}</strong> fora do raio de 30 km
                  </p>
                  <p className="mobi-home-cep-status-sub">
                    <a
                      href={`${WHATSAPP_URL}?text=${encodeURIComponent(`Olá, Mobi! Consultei meu CEP ${result.cep} e gostaria de confirmar se há atendimento.`)}`}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => trackWhatsAppClick({ source: "home_cep_bar" })}
                    >
                      Confirmar atendimento no WhatsApp
                    </a>
                  </p>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            className="mobi-home-cep-change"
            aria-label="Trocar CEP"
            onClick={() => setEditing(true)}
          >
            Trocar
          </button>
        </div>
      ) : showCityBar ? (
        <div role="status" className="mobi-home-cep-status is-eligible">
          <div className="mobi-home-cep-status-main">
            <span className="mobi-home-cep-status-icon" aria-hidden="true">
              <CheckCircle2 size={16} />
            </span>
            <div className="mobi-home-cep-status-copy">
              <p className="mobi-home-cep-status-title">
                <strong>Frete grátis em {selectedCity.label}</strong> ({selectedCity.note})
              </p>
              <p className="mobi-home-cep-status-sub">
                Entrega em até 7 dias úteis · Pague só na entrega · Confirme sua rua pelo CEP ao
                fechar.
              </p>
            </div>
          </div>
          <button type="button" className="mobi-home-cep-change" onClick={() => setEditing(true)}>
            Validar CEP
          </button>
        </div>
      ) : (
        <form
          className="mobi-home-cep-form"
          onSubmit={(event) => {
            event.preventDefault();
            void runLookup(cepInput);
          }}
        >
          <label htmlFor="mobi-home-cep-input" className="mobi-home-cep-label">
            <MapPin size={16} aria-hidden="true" />
            <span>
              Frete grátis em Nova Iguaçu e região — verifique seu CEP ou toque na sua cidade
            </span>
          </label>
          <div className="mobi-home-cep-controls">
            <input
              id="mobi-home-cep-input"
              type="text"
              inputMode="numeric"
              autoComplete="postal-code"
              placeholder="26015-000"
              maxLength={9}
              value={cepInput}
              onChange={(event) => {
                setCepInput(formatCep(event.target.value));
              }}
            />
            <button type="submit" disabled={loading}>
              {loading ? "Verificando..." : "Verificar"}
            </button>
          </div>
          <div className="mobi-home-cep-cities" role="group" aria-label="Cidades com frete grátis">
            {QUICK_REGIONAL_CITIES.map((city) => (
              <button
                key={city.id}
                type="button"
                className="mobi-home-cep-city-chip"
                onClick={() => {
                  setSelectedCity(city);
                  setResult(null);
                  setEditing(false);
                  trackSelectDeliveryCity(city.label);
                }}
              >
                {city.label}
              </button>
            ))}
          </div>
          {result && (result.status === "invalid" || result.status === "not_found") && (
            <p className="mobi-home-cep-error" role="alert">
              {result.message}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
