"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Handshake } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import type {
  PartnerApplicationSelf,
  PartnerApplicationStatus,
} from "@/lib/contracts/platform/partners";

const field = "w-full rounded-xl border border-line bg-raised px-3 py-2 text-sm text-ink";
const countries = [
  ["CR", "Costa Rica"],
  ["US", "Estados Unidos"],
  ["MX", "México"],
  ["PA", "Panamá"],
  ["GT", "Guatemala"],
  ["SV", "El Salvador"],
  ["HN", "Honduras"],
  ["NI", "Nicaragua"],
  ["CO", "Colombia"],
  ["PE", "Perú"],
  ["CL", "Chile"],
  ["AR", "Argentina"],
  ["BR", "Brasil"],
  ["ES", "España"],
  ["OTHER", "Otro país"],
] as const;
const statusText: Record<PartnerApplicationStatus, string> = {
  pending:
    "Tu solicitud está pendiente de revisión. El equipo de KYNOVA te contactará al correo verificado de tu cuenta.",
  accepted:
    "Tu solicitud fue aceptada. El equipo completará el registro y la activación del perfil de partner por separado.",
  rejected: "El equipo revisó tu solicitud. Si necesitas más información, contacta a KYNOVA.",
};

export function PartnerApplicationForm({
  initialTenantId,
  accountEmail,
}: {
  initialTenantId: string | null;
  accountEmail: string | null;
}) {
  const [tenantId, setTenantId] = useState(initialTenantId ?? "");
  const [loading, setLoading] = useState(!initialTenantId);
  const [application, setApplication] = useState<PartnerApplicationSelf | null>(null);
  const [name, setName] = useState("");
  const [countryCode, setCountryCode] = useState("CR");
  const [otherCountry, setOtherCountry] = useState("");
  const [phone, setPhone] = useState("");
  const [experience, setExperience] = useState("");
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [privacyConfirmed, setPrivacyConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const resolve = async () => {
      try {
        const response = await fetch(
          initialTenantId
            ? `/api/v1/partner-applications?tenantId=${encodeURIComponent(initialTenantId)}`
            : "/api/v1/partner-applications/program",
          { cache: "no-store" },
        );
        const body = (await response.json()) as {
          tenantId?: string | null;
          application?: PartnerApplicationSelf | null;
          error?: string;
        };
        if (!response.ok) throw new Error("No se pudo cargar el programa de Partners.");
        if (!active) return;
        if (initialTenantId) setApplication(body.application ?? null);
        else if (body.tenantId) {
          setTenantId(body.tenantId);
          const statusResponse = await fetch(
            `/api/v1/partner-applications?tenantId=${encodeURIComponent(body.tenantId)}`,
            { cache: "no-store" },
          );
          const statusBody = (await statusResponse.json()) as {
            application?: PartnerApplicationSelf | null;
          };
          if (statusResponse.ok && active) setApplication(statusBody.application ?? null);
        }
      } catch (caught) {
        if (active)
          setError(caught instanceof Error ? caught.message : "No se pudo cargar el programa.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void resolve();
    return () => {
      active = false;
    };
  }, [initialTenantId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!tenantId) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/partner-applications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tenantId,
          name,
          countryCode: countryCode === "OTHER" ? otherCountry.toUpperCase() : countryCode,
          phone: phone.replace(/[\s()-]/g, ""),
          adultConfirmed,
          privacyAccepted: privacyConfirmed,
          referralExperience: experience,
        }),
      });
      const body = (await response.json()) as {
        application?: PartnerApplicationSelf;
        error?: string;
      };
      if (!response.ok || !body.application)
        throw new Error(
          response.status === 409
            ? "Ya no se puede editar esta solicitud; contacta al equipo de KYNOVA."
            : "Revisa los datos y vuelve a intentarlo.",
        );
      setApplication(body.application);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo enviar la solicitud.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto min-h-screen max-w-3xl space-y-5 px-4 py-8 sm:px-6">
      <Link
        href="/partner-portal"
        className="inline-flex items-center gap-2 text-sm text-ink-muted hover:text-ink"
      >
        <ArrowLeft aria-hidden className="h-4 w-4" /> Portal de Partners
      </Link>
      <Card className="space-y-3 p-6">
        <Handshake aria-hidden className="h-7 w-7 text-primary" />
        <h1 className="text-2xl font-semibold">Solicitar ser partner de KYNOVA</h1>
        <p className="text-sm text-ink-muted">
          Completa tus datos para que el equipo revise tu solicitud. Enviar el formulario no activa
          un perfil, enlaces de referido ni comisiones.
        </p>
        <div className="rounded-xl border border-line p-3 text-sm">
          <p className="text-ink-muted">Correo de la cuenta para esta solicitud</p>
          <p className="break-all font-semibold text-ink">{accountEmail ?? "No disponible"}</p>
          <p className="mt-1 text-ink-muted">
            Si este correo no es el tuyo, cierra sesión e inicia con tu propio correo antes de enviar.
          </p>
        </div>
      </Card>

      {error && (
        <p role="alert" className="rounded-xl bg-danger/15 px-4 py-3 text-sm text-danger-soft">
          {error}
        </p>
      )}
      {loading ? (
        <Card className="p-5 text-sm text-ink-muted" aria-live="polite">
          Cargando formulario…
        </Card>
      ) : !tenantId ? (
        <Card className="space-y-2 p-5">
          <h2 className="font-semibold">Programa de solicitud no disponible</h2>
          <p className="text-sm text-ink-muted">
            Usa el enlace de solicitud que te compartió el equipo de Partners. Si el problema
            continúa, contacta a KYNOVA.
          </p>
        </Card>
      ) : application ? (
        <Card className="space-y-2 p-5" role="status">
          <h2 className="font-semibold">
            Solicitud{" "}
            {application.status === "pending"
              ? "enviada"
              : application.status === "accepted"
                ? "aceptada"
                : "revisada"}
          </h2>
          <p className="text-sm text-ink-muted">{statusText[application.status]}</p>
        </Card>
      ) : (
        <Card className="p-5">
          <form className="space-y-4" onSubmit={submit}>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1 text-sm">
                <span>Nombre completo</span>
                <input
                  className={field}
                  autoComplete="name"
                  required
                  minLength={2}
                  maxLength={120}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>País</span>
                <select
                  className={field}
                  value={countryCode}
                  onChange={(event) => setCountryCode(event.target.value)}
                >
                  {countries.map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {countryCode === "OTHER" && (
                <label className="space-y-1 text-sm">
                  <span>Código de país ISO de 2 letras</span>
                  <input
                    className={field}
                    required
                    minLength={2}
                    maxLength={2}
                    value={otherCountry}
                    onChange={(event) => setOtherCountry(event.target.value.toUpperCase())}
                  />
                </label>
              )}
              <label className="space-y-1 text-sm">
                <span>Teléfono con código internacional</span>
                <input
                  className={field}
                  type="tel"
                  autoComplete="tel"
                  required
                  placeholder="+506 7000 0000"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                />
                <span className="block text-xs text-ink-muted">
                  Formato internacional, por ejemplo +50670000000.
                </span>
              </label>
            </div>
            <label className="block space-y-1 text-sm">
              <span>Experiencia o canales para referir clientes (opcional)</span>
              <textarea
                className={field}
                rows={3}
                maxLength={1000}
                value={experience}
                onChange={(event) => setExperience(event.target.value)}
              />
            </label>
            <label className="flex items-start gap-3 text-sm text-ink-soft">
              <input
                className="mt-1"
                type="checkbox"
                required
                checked={adultConfirmed}
                onChange={(event) => setAdultConfirmed(event.target.checked)}
              />
              <span>
                Confirmo que tengo 18 años o más. KYNOVA registra esta confirmación, no mi fecha de
                nacimiento.
              </span>
            </label>
            <label className="flex items-start gap-3 text-sm text-ink-soft">
              <input
                className="mt-1"
                type="checkbox"
                required
                checked={privacyConfirmed}
                onChange={(event) => setPrivacyConfirmed(event.target.checked)}
              />
              <span>
                Autorizo usar estos datos para revisar mi solicitud y contactarme sobre el programa
                de Partners.
              </span>
            </label>
            <p className="text-xs text-ink-muted">
              Tu correo se toma de la cuenta verificada. No pedimos wallet ni datos de pago en esta
              etapa.
            </p>
            <Button type="submit" disabled={busy || !adultConfirmed || !privacyConfirmed}>
              {busy ? "Enviando…" : "Enviar solicitud"}
            </Button>
          </form>
        </Card>
      )}
    </main>
  );
}
