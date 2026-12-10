import { redirect } from "next/navigation";
import { Handshake } from "lucide-react";
import { pageMetadata } from "@/lib/seo/metadata";
import { loadServerSession } from "@/lib/auth/session";
import { EmptyState } from "@/components/ui/EmptyState";
import { sectionInfo } from "../_components/catalog";
import { SectionShell } from "../_components/SectionShell";
import { PartnersCenter } from "../_components/PartnersCenter";

const info = sectionInfo("partners");
export const metadata = pageMetadata({
  title: info.title,
  description: info.summary,
  path: info.href,
});

export default async function Page() {
  const session = await loadServerSession();
  if (session.kind === "anonymous") redirect("/login");
  if (session.kind !== "backend" || !session.active) {
    return (
      <SectionShell section="partners" eyebrow="Beta · datos de su empresa">
        <EmptyState icon={Handshake} title="Partners requiere una empresa conectada">
          Inicie sesión y seleccione una empresa con Backend Core habilitado.
        </EmptyState>
      </SectionShell>
    );
  }
  return (
    <SectionShell section="partners" eyebrow="Beta · datos de su empresa">
      <PartnersCenter tenantId={session.active.tenantId} companyName={session.active.name} />
    </SectionShell>
  );
}
