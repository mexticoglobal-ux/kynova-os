import { PublicShowcasePage } from "@/components/public/PublicShowcasePage";
import { es } from "@/lib/i18n/messages/es";
import { pageMetadata } from "@/lib/seo/metadata";

export const metadata = pageMetadata({
  title: es.publicPages.docs.title,
  description: es.publicPages.docs.subtitle,
  path: "/docs",
});

export default function DocsPage() {
  return <PublicShowcasePage page="docs" />;
}
