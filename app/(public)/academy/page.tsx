import { PublicShowcasePage } from "@/components/public/PublicShowcasePage";
import { es } from "@/lib/i18n/messages/es";
import { pageMetadata } from "@/lib/seo/metadata";

export const metadata = pageMetadata({
  title: es.publicPages.academy.title,
  description: es.publicPages.academy.subtitle,
  path: "/academy",
});

export default function AcademyPage() {
  return <PublicShowcasePage page="academy" />;
}
