"use client";

import { useCallback, useEffect, useState } from "react";
import { Handshake } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Table } from "@/components/ui/Table";
import {
  activeReferredClientCount,
  currentTierForPartner,
  DEFAULT_TIER_THRESHOLDS,
  PARTNER_CATEGORIES,
  programSummary,
  validTierThresholds,
  type PartnerCategory,
  type PartnerState,
  type TierThresholds,
} from "@/lib/contracts/platform/partners";

type Props = { tenantId: string; companyName: string };
const emptyState: PartnerState = {
  programs: [],
  partners: [],
  clicks: [],
  clients: [],
  commissions: [],
  adjustments: [],
  payouts: [],
  audit: [],
  sequence: 0,
};
const currency = (micros: number) =>
  new Intl.NumberFormat("es-CR", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(micros / 1_000_000);
const field = "w-full rounded-xl border border-line bg-raised px-3 py-2 text-sm text-ink";

export function PartnersCenter({ tenantId, companyName }: Props) {
  const [state, setState] = useState<PartnerState>(emptyState);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [category, setCategory] = useState<PartnerCategory>("referral");
  const [tierThresholds, setTierThresholds] = useState<TierThresholds>(DEFAULT_TIER_THRESHOLDS);
  const [strategicAgreementRef, setStrategicAgreementRef] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/v1/partners?tenantId=${encodeURIComponent(tenantId)}`, {
        cache: "no-store",
      });
      const body = (await response.json()) as { state?: PartnerState; error?: string };
      if (!response.ok || !body.state)
        throw new Error(
          body.error ??
            (response.status === 503
              ? "Supabase aún no tiene la migración Partners aplicada."
              : "No se pudo cargar Partners."),
        );
      setState(body.state);
      const loadedProgram = body.state.programs.find((item) => item.tenantId === tenantId);
      setTierThresholds(loadedProgram?.tierThresholds ?? DEFAULT_TIER_THRESHOLDS);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo conectar con Partners.");
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const command = async (value: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/v1/partners", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantId, command: value }),
      });
      const body = (await response.json()) as { state?: PartnerState; error?: string };
      if (!response.ok || !body.state)
        throw new Error(body.error ?? "No se pudo guardar el cambio.");
      setState(body.state);
      setNotice("Cambio guardado en la empresa.");
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo guardar el cambio.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const program = state.programs.find((item) => item.tenantId === tenantId);
  const summary = programSummary(state, tenantId);
  const openPayouts = state.payouts.filter(
    (item) => item.tenantId === tenantId && ["requested", "approved"].includes(item.status),
  );
  const thresholdValues = tierThresholds as readonly number[];
  const thresholdLabels = [
    `Registered · 1–${thresholdValues[0]} · 5%`,
    `Silver · ${(thresholdValues[0] ?? 10) + 1}–${thresholdValues[1] ?? 21} · 6%`,
    `Gold · ${(thresholdValues[1] ?? 21) + 1}–${thresholdValues[2] ?? 35} · 7%`,
    `Platinum · ${(thresholdValues[2] ?? 35) + 1}–${thresholdValues[3] ?? 75} · 8%`,
    `Diamond · ${(thresholdValues[3] ?? 75) + 1}–${thresholdValues[4] ?? 150} · 9%`,
    `Strategic · ${(thresholdValues[4] ?? 150) + 1}+ · 10% negociado`,
  ];

  if (loading)
    return <Card className="p-5 text-sm text-ink-muted">Cargando programa de Partners…</Card>;

  return (
    <div className="space-y-5">
      <Card className="flex flex-wrap items-start justify-between gap-4 p-5">
        <div>
          <h2 className="text-lg font-semibold">Programa de {companyName}</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Cada cambio queda guardado por empresa. Billing todavía debe enviar los pagos
            confirmados para calcular comisiones mensuales.
          </p>
        </div>
        <Badge tone="accent">Persistencia activa</Badge>
      </Card>

      {program && (
        <Card className="space-y-4 p-5">
          <div>
            <h2 className="font-semibold">Niveles por clientes activos y al día</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Puede cambiar los máximos. La escala nueva se aplica a las próximas facturas cobradas
              y no modifica comisiones ya generadas. Strategic requiere un acuerdo negociado.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {(
              [
                "Registered · máximo",
                "Silver · máximo",
                "Gold · máximo",
                "Platinum · máximo",
                "Diamond · máximo",
              ] as const
            ).map((label, index) => (
              <label key={label} className="space-y-1 text-sm">
                <span>{label}</span>
                <input
                  className={field}
                  type="number"
                  min={index === 0 ? 1 : (thresholdValues[index - 1] ?? 0) + 1}
                  step={1}
                  value={thresholdValues[index]}
                  onChange={(event) => {
                    const next = [...thresholdValues];
                    next[index] = Number(event.target.value);
                    setTierThresholds(next as unknown as TierThresholds);
                  }}
                />
              </label>
            ))}
          </div>
          <p className="text-sm text-ink-muted">{thresholdLabels.join(" · ")}</p>
          <p className="text-xs text-ink-muted">
            Cada cliente referido genera comisión sobre pagos recibidos durante un máximo de 12
            meses desde su primer período pagado. Si acumula 3 meses sin pagar y regresa, queda
            fuera de comisión de forma permanente. Cada factura espera 7 días antes de aprobarse; un
            contracargo posterior aún puede generar un ajuste.
          </p>
          <Button
            disabled={busy || !validTierThresholds(tierThresholds)}
            onClick={() => void command({ type: "program.setTierThresholds", tierThresholds })}
          >
            Guardar niveles
          </Button>
        </Card>
      )}

      {error && (
        <p role="alert" className="rounded-xl bg-danger/15 px-4 py-3 text-sm text-danger-soft">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-xl bg-success/10 px-4 py-3 text-sm text-success">
          {notice}
        </p>
      )}

      {!program ? (
        <Card className="space-y-3 p-5">
          <h2 className="font-semibold">Crear el programa de esta empresa</h2>
          <p className="text-sm text-ink-muted">
            Esto configura el programa interno y la base del enlace de referidos. El portal público
            `/r/{"{código}"}` y los pagos automáticos aún no están conectados.
          </p>
          <Button
            disabled={busy}
            onClick={() =>
              void command({ type: "program.create", linkBase: window.location.origin })
            }
          >
            Crear programa
          </Button>
        </Card>
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ["Partners activos", summary.partners.active],
              ["Por revisar", summary.partners.pending],
              ["Clientes activos", summary.clientsActive],
              ["Comisiones pendientes", currency(summary.liabilityMicros)],
            ].map(([label, value]) => (
              <Card as="li" key={label} className="space-y-1 p-4">
                <p className="text-sm text-ink-muted">{label}</p>
                <p className="text-xl font-semibold">{value}</p>
              </Card>
            ))}
          </ul>

          <Card className="space-y-4 p-5">
            <div>
              <h2 className="font-semibold">Registrar partner</h2>
              <p className="mt-1 text-sm text-ink-muted">
                Las categorías describen el aporte del socio; no fijan por sí solas la tasa.
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="space-y-1 text-sm">
                <span>Nombre</span>
                <input
                  className={field}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={120}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>Correo</span>
                <input
                  className={field}
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  maxLength={254}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>Categoría</span>
                <select
                  className={field}
                  value={category}
                  onChange={(event) => setCategory(event.target.value as PartnerCategory)}
                >
                  {PARTNER_CATEGORIES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="text-xs text-ink-muted">
              {PARTNER_CATEGORIES.find((item) => item.id === category)?.compensationNote}
            </p>
            <Button
              disabled={busy || !name.trim() || !email.trim()}
              onClick={async () => {
                if (
                  await command({ type: "partner.register", name, email, kind: "person", category })
                ) {
                  setName("");
                  setEmail("");
                }
              }}
            >
              Registrar para revisión
            </Button>
          </Card>

          <Card className="space-y-4 p-5">
            <div>
              <h2 className="font-semibold">Partners registrados</h2>
              <p className="text-sm text-ink-muted">Aprobar no envía invitaciones ni pagos.</p>
            </div>
            {state.partners.filter((item) => item.tenantId === tenantId).length === 0 ? (
              <EmptyState icon={Handshake} title="Todavía no hay partners">
                Registre el primer socio para iniciar el programa.
              </EmptyState>
            ) : (
              <Table label="Partners registrados" minWidth={680} className="text-sm">
                <thead className="text-ink-muted">
                  <tr>
                    <th className="py-2">Partner</th>
                    <th>Categoría</th>
                    <th>Nivel</th>
                    <th>Estado</th>
                    <th>Código</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {state.partners
                    .filter((item) => item.tenantId === tenantId)
                    .map((item) => {
                      const activeCount = activeReferredClientCount(state, tenantId, item.id);
                      const tier = currentTierForPartner(state, tenantId, item, program);
                      return (
                        <tr key={item.id} className="border-t border-line">
                          <td className="py-3">
                            {item.name}
                            <div className="text-xs text-ink-muted">
                              {item.email} · {activeCount} activos y al día
                            </div>
                          </td>
                          <td>
                            {PARTNER_CATEGORIES.find((role) => role.id === item.category)?.label ??
                              item.category}
                          </td>
                          <td>
                            {tier.label} · {(tier.bps ?? 0) / 100}%
                          </td>
                          <td>{item.status}</td>
                          <td>
                            <code>{item.code}</code>
                          </td>
                          <td>
                            {item.status === "pending" && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                onClick={() =>
                                  void command({ type: "partner.approve", partnerId: item.id })
                                }
                              >
                                Aprobar
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </Table>
            )}
            {state.partners.some(
              (item) =>
                item.tenantId === tenantId &&
                item.status === "active" &&
                activeReferredClientCount(state, tenantId, item.id) > thresholdValues[4] &&
                item.tierId !== "strategic",
            ) && (
              <div className="space-y-2 border-t border-line pt-4">
                <label className="block max-w-lg space-y-1 text-sm">
                  <span>Referencia del acuerdo Strategic negociado</span>
                  <input
                    className={field}
                    value={strategicAgreementRef}
                    onChange={(event) => setStrategicAgreementRef(event.target.value)}
                    maxLength={200}
                    placeholder="Contrato o referencia aprobada"
                  />
                </label>
                {state.partners
                  .filter(
                    (item) =>
                      item.tenantId === tenantId &&
                      item.status === "active" &&
                      activeReferredClientCount(state, tenantId, item.id) > thresholdValues[4] &&
                      item.tierId !== "strategic",
                  )
                  .map((item) => (
                    <Button
                      key={item.id}
                      size="sm"
                      variant="secondary"
                      disabled={busy || !strategicAgreementRef.trim()}
                      onClick={() =>
                        void command({
                          type: "partner.setTier",
                          partnerId: item.id,
                          tierId: "strategic",
                          agreementRef: strategicAgreementRef,
                        })
                      }
                    >
                      Aprobar Strategic negociado · {item.name}
                    </Button>
                  ))}
              </div>
            )}
          </Card>

          <Card className="space-y-3 p-5">
            <h2 className="font-semibold">Control de pagos</h2>
            <p className="text-sm text-ink-muted">
              Pagos automáticos todavía no están conectados. Los importes solo se calcularán al
              recibir eventos de Billing; cada pago requiere solicitud, aprobación de otra persona y
              registro de referencia externa.
            </p>
            {openPayouts.length > 0 ? (
              <p className="text-sm">
                {openPayouts.length} solicitudes de pago requieren revisión.
              </p>
            ) : (
              <p className="text-sm text-ink-muted">No hay solicitudes pendientes.</p>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
