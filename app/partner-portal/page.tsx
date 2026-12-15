import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { loadServerSession } from "@/lib/auth/session";
import { PartnerPortal } from "./PartnerPortal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Portal de Partners",
  robots: { index: false, follow: false },
};

export default async function PartnerPortalPage() {
  const session = await loadServerSession();
  if (session.kind === "anonymous")
    redirect(`/login?next=${encodeURIComponent("/partner-portal")}`);
  if (session.kind === "unavailable")
    return (
      <main className="mx-auto grid min-h-screen max-w-5xl place-items-center px-4 py-10">
        <Card className="p-6 text-sm text-ink-soft" role="alert">
          No pudimos conectar con KYNOVA. Recarga en un momento.
        </Card>
      </main>
    );
  if (session.kind === "demo")
    return (
      <main className="mx-auto grid min-h-screen max-w-5xl place-items-center px-4 py-10">
        <Card className="max-w-xl space-y-2 p-6">
          <h1 className="text-xl font-semibold">Portal de Partners</h1>
          <p className="text-sm text-ink-muted">
            El portal seguro requiere la base de datos conectada. No mostraremos información de
            demostración como si fueran comisiones reales.
          </p>
        </Card>
      </main>
    );
  return <PartnerPortal />;
}
