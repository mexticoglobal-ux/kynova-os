"use client";

import { useEffect, useMemo, useState } from "react";
import { buttonClass } from "@/components/ui/Button";
import type { SessionDto } from "@/lib/contracts/backend";

const PLANS = [
  { code: "starter", name: "Starter", price: 249, tasks: "300", aiBudget: "US$3.68" },
  { code: "professional", name: "Professional", price: 599, tasks: "3,000", aiBudget: "US$9.28" },
  { code: "business", name: "Business", price: 1_500, tasks: "15,000", aiBudget: "US$23.70" },
] as const;
const PROVIDERS = [
  { id: "makapay", name: "MakaPay · cripto" },
  { id: "paypal", name: "PayPal · tarjeta/cuenta" },
] as const;
type ProviderState = {
  enabled: boolean;
  missing: string[];
  mode: "sandbox" | "live" | "not_applicable" | "not_configured";
};
type ProviderReadiness = Record<
  (typeof PROVIDERS)[number]["id"],
  { checkout: ProviderState; webhook: ProviderState }
>;
const requirementLabel: Record<string, string> = {
  KYNOVA_MEMBERSHIP_PROVIDERS: "activar el proveedor en KYNOVA",
  PAYPAL_CLIENT_ID: "Client ID de PayPal",
  PAYPAL_CLIENT_SECRET: "Client Secret de PayPal",
  PAYPAL_WEBHOOK_ID: "Webhook ID de PayPal",
  PAYPAL_ENVIRONMENT: "entorno Sandbox o Live de PayPal",
  KYNOVA_PUBLIC_BASE_URL: "URL pública HTTPS de KYNOVA",
  MAKAPAY_API_KEY: "API Key de MakaPay",
  MAKAPAY_WEBHOOK_SIGNING_KEY: "llave de firma del webhook MakaPay",
  MAKAPAY_MERCHANT_ADDRESS: "billetera receptora MakaPay",
  MAKAPAY_CHAIN_ID: "red configurada en MakaPay",
  MAKAPAY_TOKEN_ADDRESS: "token configurado en MakaPay",
  MAKAPAY_TOKEN_CURRENCY: "confirmar que el token está fijado a USD",
};

export function MembershipCheckoutPanel() {
  const [memberships, setMemberships] = useState<SessionDto["memberships"]>([]);
  const [tenantId, setTenantId] = useState("");
  const [planCode, setPlanCode] = useState<(typeof PLANS)[number]["code"]>("starter");
  const [provider, setProvider] = useState<(typeof PROVIDERS)[number]["id"]>("paypal");
  const [message, setMessage] = useState("Cargando tus empresas…");
  const [readiness, setReadiness] = useState<ProviderReadiness | null>(null);
  const [busy, setBusy] = useState(false);
  const eligible = useMemo(
    () => memberships.filter((item) => item.role === "owner" || item.role === "admin"),
    [memberships],
  );

  useEffect(() => {
    let active = true;
    void fetch("/api/v1/billing/providers", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json()) as { providers?: ProviderReadiness };
        if (active && body.providers) setReadiness(body.providers);
      })
      .catch(() => undefined);
    void fetch("/api/v1/me", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok)
          throw new Error(
            response.status === 401
              ? "Inicia sesión para pagar una membresía."
              : "No se pudieron cargar tus empresas.",
          );
        const session = (await response.json()) as Partial<SessionDto>;
        if (!Array.isArray(session.memberships))
          throw new Error("No encontramos empresas disponibles para esta cuenta.");
        const admins = session.memberships.filter(
          (item) => item.role === "owner" || item.role === "admin",
        );
        if (active) {
          setMemberships(session.memberships);
          setTenantId(admins[0]?.tenantId ?? "");
          setMessage(
            admins.length
              ? "Elige empresa, paquete y forma de pago."
              : "Solo el propietario o administrador puede comprar para una empresa.",
          );
        }
      })
      .catch((error: unknown) => {
        if (active)
          setMessage(
            error instanceof Error ? error.message : "No se pudieron cargar tus empresas.",
          );
      });
    return () => {
      active = false;
    };
  }, []);

  async function startCheckout() {
    if (!tenantId || busy) return;
    setBusy(true);
    setMessage("Preparando una orden segura…");
    try {
      const response = await fetch("/api/v1/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tenantId,
          planCode,
          provider,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Costa_Rica",
        }),
      });
      const result = (await response.json()) as { checkoutUrl?: string; error?: string };
      if (!response.ok || !result.checkoutUrl) {
        const errors: Record<string, string> = {
          not_configured: `Falta configurar las credenciales comerciales de ${provider === "paypal" ? "PayPal" : "MakaPay"}. No se hizo ningún cobro.`,
          provider_disabled: "Esta forma de pago aún no está habilitada.",
          invalid_plan: "Ese paquete no está disponible para compra.",
          forbidden: "Necesitas rol de propietario o administrador en esa empresa.",
          unauthorized: "Inicia sesión de nuevo para continuar.",
        };
        throw new Error(
          errors[result.error ?? ""] ?? "No se creó la orden y no se hizo ningún cobro.",
        );
      }
      window.location.assign(result.checkoutUrl);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo iniciar el pago.");
      setBusy(false);
    }
  }

  const selected = PLANS.find((item) => item.code === planCode) ?? PLANS[0];
  const selectedProvider = readiness?.[provider];
  const missingText = (missing: string[]) =>
    missing.map((item) => requirementLabel[item] ?? item).join(" · ");

  return (
    <section
      className="rounded-2xl border border-line bg-surface p-5 shadow-sm"
      aria-labelledby="membership-checkout-title"
    >
      <div className="max-w-3xl">
        <p className="text-xs font-semibold uppercase tracking-[0.15em] text-ink-muted">
          Cobro de membresía KYNOVA
        </p>
        <h2 id="membership-checkout-title" className="mt-2 text-xl font-semibold">
          Iniciar un pago
        </h2>
        <p className="mt-2 text-sm text-ink-muted">
          La orden se crea con el precio del servidor y se activa únicamente cuando el proveedor
          confirma el pago. Si faltan credenciales, se detiene sin cobrar.
        </p>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1.5 text-sm font-medium">
          Empresa
          <select
            value={tenantId}
            onChange={(event) => setTenantId(event.target.value)}
            className="rounded-lg border border-line bg-canvas px-3 py-2"
            disabled={!eligible.length}
          >
            {eligible.length ? (
              eligible.map((item) => (
                <option key={item.tenantId} value={item.tenantId}>
                  {item.name}
                </option>
              ))
            ) : (
              <option value="">Sin empresas administrables</option>
            )}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Paquete
          <select
            value={planCode}
            onChange={(event) => setPlanCode(event.target.value as typeof planCode)}
            className="rounded-lg border border-line bg-canvas px-3 py-2"
          >
            {PLANS.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name} · US${item.price.toLocaleString("en-US")}/mes
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Forma de pago
          <select
            value={provider}
            onChange={(event) => setProvider(event.target.value as typeof provider)}
            className="rounded-lg border border-line bg-canvas px-3 py-2"
          >
            {PROVIDERS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="mt-3 text-sm text-ink-muted">
        {selected.tasks} tareas de NEX al mes · Tope interno de costo IA para KYNOVA:{" "}
        {selected.aiBudget}. Ese tope no se cobra aparte al cliente.
      </p>
      {selectedProvider && (
        <div
          className="mt-3 rounded-xl border border-line bg-raised p-3 text-sm"
          aria-live="polite"
        >
          <p className="font-medium">
            Estado de {provider === "paypal" ? "PayPal" : "MakaPay"} ·{" "}
            {selectedProvider.checkout.mode === "sandbox"
              ? "Sandbox"
              : selectedProvider.checkout.mode === "live"
                ? "Live"
                : selectedProvider.checkout.mode === "not_applicable"
                  ? "proveedor externo"
                  : "entorno sin configurar"}
          </p>
          <p className="mt-1 text-ink-muted">
            Checkout:{" "}
            {selectedProvider.checkout.enabled
              ? "listo para crear una orden"
              : `incompleto · falta ${missingText(selectedProvider.checkout.missing)}`}
            .
          </p>
          <p className="mt-1 text-ink-muted">
            Confirmación webhook:{" "}
            {selectedProvider.webhook.enabled
              ? "configurada"
              : `pendiente · falta ${missingText(selectedProvider.webhook.missing)}`}
            .
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            Diagnóstico de configuración; no hace cobros ni revela valores secretos.
          </p>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={startCheckout}
          disabled={!tenantId || busy}
          className={buttonClass("primary", "md")}
        >
          {busy ? "Preparando…" : `Continuar a ${provider === "paypal" ? "PayPal" : "MakaPay"}`}
        </button>
        <p role="status" aria-live="polite" className="text-sm text-ink-muted">
          {message}
        </p>
      </div>
      <p className="mt-4 text-xs text-ink-muted">
        El checkout habilitado ahora es de pago único. El cliente inicia cada renovación mensual;
        todavía no hay cobro automático recurrente ni desembolso automático a partners.
      </p>
    </section>
  );
}
