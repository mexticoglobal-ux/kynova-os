"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";

type Membership = { tenantId: string; name: string; role: string };
type SetupResult = {
  webhookUrl: string;
  inboundKey: string;
  verifyToken: string;
  senderEnabled: boolean;
};

const ERROR_LABEL: Record<string, string> = {
  invalid_request: "Revisa los datos ingresados.",
  forbidden: "Solo el propietario o administrador de esta empresa puede conectar WhatsApp.",
  configuration_invalid: "El identificador, versión o token no tiene el formato esperado.",
  provider_rejected: "Meta rechazó el token o no tiene acceso al número indicado.",
  provider_unavailable: "Meta o la base no están disponibles. Inténtalo más tarde.",
  provider_response_invalid: "Meta devolvió una respuesta que no se pudo validar.",
  not_configured:
    "Falta configurar URL HTTPS, secretos de Meta/Supabase o la llave de cifrado en este entorno.",
  already_connected: "Este Phone Number ID ya está conectado a una cuenta de KYNOVA.",
};

export function WhatsappSetupForm() {
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [tenantId, setTenantId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [apiVersion, setApiVersion] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SetupResult | null>(null);

  useEffect(() => {
    let active = true;
    void fetch("/api/v1/me", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok)
          throw new Error("No pudimos cargar tus empresas. Inicia sesión de nuevo.");
        const data = (await response.json()) as { memberships?: Membership[] };
        const allowed = (data.memberships ?? []).filter(
          (item) => item.role === "owner" || item.role === "admin",
        );
        if (!active) return;
        setMemberships(allowed);
        if (allowed.length) setTenantId(allowed[0].tenantId);
      })
      .catch((cause: unknown) => {
        if (active)
          setError(cause instanceof Error ? cause.message : "No pudimos cargar tus empresas.");
      });
    return () => {
      active = false;
    };
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await fetch("/api/v1/integrations/whatsapp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantId, displayName, phoneNumberId, apiVersion, accessToken }),
      });
      const body = (await response.json()) as Partial<SetupResult> & { error?: string };
      if (!response.ok || !body.webhookUrl || !body.inboundKey || !body.verifyToken)
        throw new Error(ERROR_LABEL[body.error ?? ""] ?? "No pudimos configurar WhatsApp.");
      setResult(body as SetupResult);
      setAccessToken("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pudimos configurar WhatsApp.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card as="section" className="space-y-5 p-5" aria-label="Configurar WhatsApp">
      <div>
        <h2 className="text-lg font-semibold">Conectar WhatsApp Cloud API</h2>
        <p className="mt-1 text-sm text-ink-muted">
          NEX guarda el token cifrado y configura una dirección de webhook por empresa. Al conectar,
          el servidor valida el acceso con Meta.
        </p>
      </div>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
        <label className="space-y-1 text-sm">
          <span>Empresa</span>
          <select
            required
            className="w-full rounded-xl border border-line bg-raised px-3 py-2"
            value={tenantId}
            onChange={(event) => setTenantId(event.target.value)}
          >
            <option value="">Elige una empresa…</option>
            {memberships.map((item) => (
              <option key={item.tenantId} value={item.tenantId}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span>Nombre de la conexión</span>
          <input
            required
            maxLength={120}
            className="w-full rounded-xl border border-line bg-raised px-3 py-2"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="WhatsApp de Nova"
          />
        </label>
        <label className="space-y-1 text-sm">
          <span>Phone Number ID de Meta</span>
          <input
            required
            inputMode="numeric"
            pattern="[0-9]{5,32}"
            className="w-full rounded-xl border border-line bg-raised px-3 py-2"
            value={phoneNumberId}
            onChange={(event) => setPhoneNumberId(event.target.value)}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span>Versión de Graph API</span>
          <input
            required
            pattern="v[0-9]+\.[0-9]+"
            className="w-full rounded-xl border border-line bg-raised px-3 py-2"
            value={apiVersion}
            onChange={(event) => setApiVersion(event.target.value)}
            placeholder="vXX.X"
          />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span>Token de acceso de Meta</span>
          <input
            required
            type="password"
            autoComplete="off"
            className="w-full rounded-xl border border-line bg-raised px-3 py-2"
            value={accessToken}
            onChange={(event) => setAccessToken(event.target.value)}
          />
        </label>
        <div className="space-y-3 sm:col-span-2">
          <p className="text-xs text-ink-muted">
            El token no se muestra ni se guarda en el navegador después de conectar. En esta etapa,
            cada respuesta de NEX todavía requiere aprobación humana antes de enviarse.
          </p>
          {error && (
            <p role="alert" className="rounded-xl bg-danger/15 px-3 py-2 text-sm text-danger-soft">
              {error}
            </p>
          )}
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !tenantId || memberships.length === 0}
          >
            {busy ? "Verificando con Meta…" : "Verificar y conectar"}
          </Button>
        </div>
      </form>
      {result && <OneTimeKeys result={result} />}
    </Card>
  );
}

function OneTimeKeys({ result }: { result: SetupResult }) {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(label: string, value: string) {
    await navigator.clipboard.writeText(value);
    setCopied(label);
  }
  const values = [
    ["URL de devolución de llamada", result.webhookUrl],
    ["Token de verificación", result.verifyToken],
  ] as const;
  return (
    <div className="space-y-3 rounded-xl border border-warning/40 bg-warning/10 p-4">
      <h3 className="font-semibold">Conexión preparada · guarda estos datos ahora</h3>
      <p className="text-sm text-ink-muted">
        Meta los solicita al configurar el webhook, suscríbelo al campo <code>messages</code>.
        KYNOVA no puede volver a mostrar el token de verificación ni la llave de entrada.
      </p>
      {values.map(([label, value]) => (
        <div key={label} className="space-y-1">
          <p className="text-xs font-medium">{label}</p>
          <div className="flex gap-2">
            <input
              readOnly
              className="min-w-0 flex-1 rounded-lg border border-line bg-raised px-2 py-1.5 text-xs"
              value={value}
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button size="sm" variant="secondary" onClick={() => void copy(label, value)}>
              Copiar
            </Button>
          </div>
        </div>
      ))}
      <div className="space-y-1">
        <p className="text-xs font-medium">Llave de entrada</p>
        <div className="flex gap-2">
          <input
            readOnly
            className="min-w-0 flex-1 rounded-lg border border-line bg-raised px-2 py-1.5 text-xs"
            value={result.inboundKey}
            onFocus={(event) => event.currentTarget.select()}
          />
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void copy("Llave de entrada", result.inboundKey)}
          >
            Copiar
          </Button>
        </div>
      </div>
      {copied && (
        <p role="status" className="text-xs">
          {copied} copiado
        </p>
      )}
      <p className="text-sm font-medium">
        {result.senderEnabled
          ? "El trabajador de envío programado está habilitado en este entorno; cada respuesta de NEX aún requiere aprobación humana."
          : "El trabajador de envío programado está apagado en este entorno."}{" "}
        Los mensajes entrantes no generan respuestas automáticas.
      </p>
    </div>
  );
}
