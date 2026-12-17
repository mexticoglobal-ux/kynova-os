"use client";

import { useEffect, useState } from "react";

type Result = { state: "working" | "done" | "error"; message: string };

export function CapturePayPalReturn() {
  const [result, setResult] = useState<Result>({
    state: "working",
    message: "Confirmando el pago con PayPal…",
  });

  useEffect(() => {
    const providerOrderId = new URLSearchParams(window.location.search).get("token");
    if (!providerOrderId || !/^[A-Za-z0-9-]{5,64}$/.test(providerOrderId)) {
      setResult({ state: "error", message: "No encontramos una orden PayPal válida." });
      return;
    }
    let active = true;
    void fetch("/api/v1/billing/paypal/capture", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerOrderId }),
    })
      .then(async (response) => {
        const body = (await response.json()) as { disposition?: string; error?: string };
        if (
          response.ok &&
          ["applied", "duplicate_order_payment"].includes(body.disposition ?? "")
        ) {
          if (active)
            setResult({
              state: "done",
              message: "Pago confirmado. La membresía quedó registrada en KYNOVA.",
            });
          return;
        }
        if (response.ok)
          throw new Error(
            "PayPal respondió, pero KYNOVA no pudo aplicar esta orden automáticamente. No se activó el plan; contacta soporte con tu comprobante.",
          );
        throw new Error(
          body.error === "unauthorized"
            ? "Inicia sesión en KYNOVA y vuelve a abrir el enlace de pago."
            : "No logramos verificar el pago con PayPal. El plan no se activó.",
        );
      })
      .catch((error: unknown) => {
        if (active)
          setResult({
            state: "error",
            message: error instanceof Error ? error.message : "No pudimos confirmar el pago.",
          });
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-xl flex-col justify-center px-6 py-16">
      <h1 className="text-3xl font-semibold">Pago de membresía</h1>
      <p className="mt-4 text-ink-muted" role="status" aria-live="polite">
        {result.message}
      </p>
      {result.state === "error" && (
        <a className="mt-6 w-fit underline" href="/platform/billing">
          Volver a facturación
        </a>
      )}
    </main>
  );
}
