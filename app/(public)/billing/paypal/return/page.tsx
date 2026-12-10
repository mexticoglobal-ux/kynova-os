import { Suspense } from "react";
import { CapturePayPalReturn } from "./CapturePayPalReturn";

export const dynamic = "force-dynamic";

export default function PayPalReturnPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-xl px-6 py-16">Confirmando pago…</main>}>
      <CapturePayPalReturn />
    </Suspense>
  );
}
