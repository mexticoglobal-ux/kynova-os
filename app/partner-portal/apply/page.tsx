import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { loadServerSession } from "@/lib/auth/session";
import { PartnerApplicationForm } from "./PartnerApplicationForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Solicitar ser partner · KYNOVA",
  robots: { index: false, follow: false },
};

export default async function PartnerApplicationPage({
  searchParams,
}: {
  searchParams: Promise<{ tenantId?: string }>;
}) {
  const session = await loadServerSession();
  const query = await searchParams;
  const tenantId = query.tenantId ?? null;
  if (session.kind === "anonymous")
    redirect(
      `/login?next=${encodeURIComponent(`/partner-portal/apply${tenantId ? `?tenantId=${tenantId}` : ""}`)}`,
    );
  if (session.kind === "unavailable")
    return (
      <main className="mx-auto grid min-h-screen max-w-3xl place-items-center px-4 py-10">
        <Card className="p-6 text-sm text-ink-soft" role="alert">
          No pudimos conectar con KYNOVA. Recarga en un momento.
        </Card>
      </main>
    );
  if (session.kind === "demo")
    return (
      <main className="mx-auto grid min-h-screen max-w-3xl place-items-center px-4 py-10">
        <Card className="p-6 text-sm text-ink-soft">
          Las solicitudes de Partners requieren una cuenta conectada y correo verificado.
        </Card>
      </main>
    );
  return <PartnerApplicationForm initialTenantId={tenantId} accountEmail={session.session.email} />;
}
