// What each membership provider can do TODAY in this code, and what is still missing before it could charge anyone. Nothing here is "connected": no merchant account, credential,
// real notification or verified reconciliation exists for any of them. Documentation read on 2026-12-03.

import type { MembershipProvider } from "@/lib/contracts/membership-payments";

export type ProviderState = {
  id: MembershipProvider;
  /** built: code exists and is off until configured and activated. disabled: no code may verify its notifications, so it can never be switched on. */
  code: "built" | "disabled";
  checkout: "payment_link" | "orders" | "none";
  webhook: "implemented" | "blocked";
  /** automatic recurring charges: none is implemented, and none is claimed where it is not documented */ recurring: false;
  requirements: readonly string[];
  source: string;
};

export const PROVIDER_STATES: readonly ProviderState[] = [
  {
    id: "makapay",
    code: "built",
    checkout: "payment_link",
    webhook: "implemented",
    recurring: false,
    source: "https://makapay.io/es/integrations/api/",
    requirements: [
      "Cuenta de comercio MakaPay a nombre de KYNOVA, con términos aceptados y billetera receptora verificada.",
      "Red y token aprobados; confirmar que es una moneda estable en USD (el precio se cobra 1:1) y registrar esa decisión.",
      "Llaves API y de firma en secretos del servidor; URL pública HTTPS del webhook registrada en su panel.",
      "Un payload oficial de prueba que confirme la firma, los nombres de eventos y el identificador de pago.",
      "Escrito de MakaPay sobre comisión (no viene en la notificación), reembolsos y reintentos; cargos recurrentes automáticos no documentados.",
      "Conciliación verificada contra la cadena y el panel con un pago real pequeño.",
    ],
  },
  {
    id: "paypal",
    code: "built",
    checkout: "orders",
    webhook: "implemented",
    recurring: false,
    source: "https://developer.paypal.com/api/rest/webhooks/rest",
    requirements: [
      "Cuenta PayPal Business de KYNOVA verificada; confirmar con PayPal que en Costa Rica puede recibir, usar Checkout y, si se quiere, Subscriptions (no confirmado en su documentación pública).",
      "App REST (sandbox y live) con client id y secreto; webhook creado y su webhook id.",
      "Decidir Orders (pago mensual iniciado por el cliente) o Subscriptions (cobro automático, requiere plan en PayPal y su propio flujo).",
      "Checkout Orders v2 de un solo pago creado en servidor; la renovación mensual no es automática.",
      "Eventos reales de sandbox que confirmen los campos de captura y reembolso; construir reversos, disputas y ventas de suscripción.",
    ],
  },
  {
    id: "tilopay",
    code: "disabled",
    checkout: "none",
    webhook: "blocked",
    recurring: false,
    source: "https://tilopay.com/en/developers/api/webhooks",
    requirements: [
      "Contrato de comercio con Tilopay y cuenta de pruebas (registro en su portal de desarrolladores).",
      "Pedir a soporte el algoritmo de verificación del webhook de adquirencia (orderHash no es público) y la especificación del webhook de processPayment.",
      "Endpoint oficial de consulta de pago para confirmar el estado antes de aplicar.",
      "Tarifas, monedas, plazos de liquidación y reglas de contracargo por escrito.",
    ],
  },
  {
    id: "dlocal",
    code: "disabled",
    checkout: "none",
    webhook: "blocked",
    recurring: false,
    source: "https://docs.dlocal.com/reference/verifications-notifications",
    requirements: [
      "Contrato comercial con dLocal y confirmación de que cubre cobros de KYNOVA desde Costa Rica y los países objetivo.",
      "Credenciales de sandbox (x-login, llaves) y la fórmula exacta de firma de las notificaciones DE PAGO (no quedó documentada en lo leído).",
      "Payloads de prueba de pago, reembolso y contracargo; endpoint de consulta del pago.",
      "Tarifas, conversión de moneda y calendario de liquidación por escrito.",
    ],
  },
];
