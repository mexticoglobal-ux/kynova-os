export const dynamic = "force-dynamic";

export default function PayPalCancelPage() {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-xl flex-col justify-center px-6 py-16">
      <h1 className="text-3xl font-semibold">Pago cancelado</h1>
      <p className="mt-4 text-ink-muted">
        PayPal no confirmó ningún cobro. Puedes volver a facturación para intentarlo más tarde.
      </p>
      <a className="mt-6 w-fit underline" href="/platform/billing">
        Volver a facturación
      </a>
    </main>
  );
}
