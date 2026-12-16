"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Copy, Handshake, Users, Wallet } from "lucide-react";
import { buttonClass } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import type { PartnerPortalData } from "@/lib/contracts/platform/partners";

const currency = (micros: number) =>
  new Intl.NumberFormat("es-CR", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(micros / 1_000_000);
const date = (value: string | undefined) => {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf())
    ? "—"
    : new Intl.DateTimeFormat("es-CR", { dateStyle: "medium" }).format(parsed);
};
const tierNames: Record<string, string> = {
  registered: "Registered",
  silver: "Silver",
  gold: "Gold",
  platinum: "Platinum",
  diamond: "Diamond",
  strategic: "Strategic",
};
const clientStatus: Record<string, string> = {
  signedUp: "Registrado",
  active: "Activo y pagando",
  paused: "En pausa",
  churned: "Cancelado",
  rejected: "En revisión",
};
const itemStatus: Record<string, string> = {
  validating: "Validando · 7 días",
  approved: "Aprobada",
  paid: "Pagada",
  voided: "Anulada",
  requested: "Solicitado",
  rejected: "Rechazado",
};

export function PartnerPortal() {
  const [portal, setPortal] = useState<PartnerPortalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"code" | "link" | null>(null);

  useEffect(() => {
    let active = true;
    void fetch("/api/v1/partner-portal", { cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as {
          portal?: PartnerPortalData;
          error?: string;
        };
        if (response.status === 404) throw new Error("not_partner");
        if (response.status === 403) throw new Error("verify_email");
        if (!response.ok || !body.portal) throw new Error("unavailable");
        if (active) setPortal(body.portal);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        setError(
          caught instanceof Error && caught.message === "verify_email"
            ? "Para entrar, confirma tu correo de acceso y vuelve a iniciar sesión."
            : caught instanceof Error && caught.message === "not_partner"
              ? "Este correo todavía no tiene un perfil de partner activo. Pide al equipo de KYNOVA que confirme el registro y que el correo coincida con tu cuenta verificada."
              : "No pudimos cargar el portal ahora. Verifica que la migración del portal esté aplicada en Preview e inténtalo de nuevo.",
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function copyValue(value: string, kind: "code" | "link") {
    if (!portal) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      setError(
        "El navegador no permitió copiar el código. Puedes seleccionarlo y copiarlo manualmente.",
      );
    }
  }

  if (loading)
    return (
      <main className="mx-auto min-h-screen max-w-6xl space-y-5 px-4 py-8 sm:px-6">
        <Card className="p-6 text-sm text-ink-muted" aria-live="polite">
          Cargando tu portal seguro…
        </Card>
      </main>
    );

  return (
    <main className="mx-auto min-h-screen max-w-6xl space-y-5 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm text-ink-muted hover:text-ink"
          >
            <ArrowLeft aria-hidden className="h-4 w-4" /> KYNOVA
          </Link>
          <h1 className="mt-3 text-3xl font-semibold">Portal de Partners</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Tu actividad y comisiones, bajo tu propio acceso.
          </p>
        </div>
      </header>

      {error && (
        <p role="alert" className="rounded-xl bg-danger/15 px-4 py-3 text-sm text-danger-soft">
          {error}
        </p>
      )}

      {!portal ? (
        <Card className="space-y-3 p-6">
          <Handshake aria-hidden className="h-7 w-7 text-primary" />
          <h2 className="text-lg font-semibold">No encontramos un perfil activo</h2>
          <p className="max-w-2xl text-sm text-ink-muted">
            El acceso se concede al correo verificado que KYNOVA registró para el partner. No
            necesitas pertenecer a una empresa ni verás datos de otras compañías.
          </p>
          <Link href="/partner-portal/apply" className={buttonClass("primary")}>
            Solicitar ser partner
          </Link>
        </Card>
      ) : (
        <>
          <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div>
              <p className="text-sm text-ink-muted">Partner</p>
              <h2 className="mt-1 text-2xl font-semibold">{portal.partner.name}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="success" dot>
                Activo
              </Badge>
              <Badge tone="primary">
                {tierNames[portal.partner.tier]} · {portal.partner.ratePercent}%
              </Badge>
            </div>
          </Card>

          <section
            aria-label="Resumen de partner"
            className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
          >
            <Card className="space-y-2 p-5">
              <Users aria-hidden className="h-5 w-5 text-primary" />
              <p className="text-sm text-ink-muted">Clientes activos y pagando</p>
              <p className="text-2xl font-semibold">{portal.metrics.activePayingClients}</p>
              <p className="text-xs text-ink-muted">
                {portal.metrics.signups} referidos registrados
              </p>
            </Card>
            <Card className="space-y-2 p-5">
              <Wallet aria-hidden className="h-5 w-5 text-primary" />
              <p className="text-sm text-ink-muted">Saldo disponible</p>
              <p className="text-2xl font-semibold">{currency(portal.metrics.availableMicros)}</p>
              <p className="text-xs text-ink-muted">
                Mínimo para solicitar: {currency(portal.metrics.minimumPayoutMicros)}
              </p>
            </Card>
            <Card className="space-y-2 p-5">
              <p className="text-sm text-ink-muted">En validación</p>
              <p className="text-2xl font-semibold">{currency(portal.metrics.validatingMicros)}</p>
              <p className="text-xs text-ink-muted">Cada comisión espera 7 días</p>
            </Card>
            <Card className="space-y-2 p-5">
              <p className="text-sm text-ink-muted">Aprobado · histórico pagado</p>
              <p className="text-xl font-semibold">{currency(portal.metrics.approvedMicros)}</p>
              <p className="text-xs text-ink-muted">
                Pagado: {currency(portal.metrics.paidMicros)}
              </p>
            </Card>
          </section>

          <Card className="space-y-4 p-5">
            <div>
              <h2 className="font-semibold">Invita clientes</h2>
              <p className="mt-1 text-sm text-ink-muted">
                Comparte tu código oficial: las comisiones aplican a clientes referidos que
                contraten y paguen.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <code className="rounded-lg border border-line bg-shade px-4 py-3 text-base font-semibold tracking-wider">
                {portal.partner.code}
              </code>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void copyValue(portal.partner.code, "code")}
              >
                <Copy aria-hidden className="h-4 w-4" />
                {copied === "code" ? "Código copiado" : "Copiar código"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void copyValue(portal.partner.link, "link")}
              >
                <Copy aria-hidden className="h-4 w-4" />
                {copied === "link" ? "Enlace copiado" : "Copiar enlace"}
              </Button>
            </div>
            <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm text-ink-soft">
              El enlace conserva la referencia durante 30 días y, al crear una empresa con el mismo
              acceso verificado, KYNOVA registra el referido. Las comisiones solo nacen cuando
              Billing confirma un pago real.
            </p>
            <p className="break-all text-xs text-ink-muted">{portal.partner.link}</p>
          </Card>

          <Card className="space-y-4 p-5">
            <div>
              <h2 className="font-semibold">Clientes referidos</h2>
              <p className="mt-1 text-sm text-ink-muted">
                Mostramos etiquetas y estado; no exponemos correos ni datos de facturación.
              </p>
            </div>
            {portal.clients.length === 0 ? (
              <p className="text-sm text-ink-muted">
                Todavía no hay clientes referidos registrados.
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {portal.clients.map((client, index) => (
                  <li
                    key={`${client.since}-${index}`}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                  >
                    <span className="font-medium">{client.label}</span>
                    <span className="text-ink-muted">
                      {clientStatus[client.status] ?? client.status}
                    </span>
                    <span className="text-ink-muted">{client.planId ?? "Plan por definir"}</span>
                    <span className="text-ink-muted">Desde {date(client.since)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="space-y-4 p-5">
              <h2 className="font-semibold">Comisiones</h2>
              {portal.commissions.length === 0 ? (
                <p className="text-sm text-ink-muted">
                  Las comisiones aparecerán cuando Billing confirme pagos de membresía.
                </p>
              ) : (
                <ul className="divide-y divide-line">
                  {portal.commissions.map((commission, index) => (
                    <li
                      key={`${commission.periodStart}-${index}`}
                      className="flex flex-wrap justify-between gap-2 py-3 text-sm"
                    >
                      <span>{date(commission.periodStart)}</span>
                      <span>{currency(commission.amountMicros)}</span>
                      <span className="text-ink-muted">
                        {itemStatus[commission.status] ?? commission.status}
                      </span>
                      {commission.status === "validating" && (
                        <span className="w-full text-xs text-ink-muted">
                          Validación hasta {date(commission.validUntil)}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card className="space-y-4 p-5">
              <h2 className="font-semibold">Pagos al partner</h2>
              {portal.payouts.length === 0 ? (
                <p className="text-sm text-ink-muted">Todavía no hay pagos registrados.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {portal.payouts.map((payout, index) => (
                    <li
                      key={`${payout.requestedAt}-${index}`}
                      className="flex flex-wrap justify-between gap-2 py-3 text-sm"
                    >
                      <span>{currency(payout.amountMicros)}</span>
                      <span>{itemStatus[payout.status] ?? payout.status}</span>
                      <span className="text-ink-muted">Solicitado {date(payout.requestedAt)}</span>
                      {payout.paidAt && (
                        <span className="w-full text-xs text-ink-muted">
                          Pagado {date(payout.paidAt)}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-ink-muted">
                Los retiros se procesan fuera de KYNOVA y requieren aprobación del equipo. No hay
                pagos automáticos conectados.
              </p>
            </Card>
          </div>
        </>
      )}
    </main>
  );
}
