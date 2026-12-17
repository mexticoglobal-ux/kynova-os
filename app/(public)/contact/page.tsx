import { PublicShowcasePage } from "@/components/public/PublicShowcasePage";
import { es } from "@/lib/i18n/messages/es";
import { pageMetadata } from "@/lib/seo/metadata";

export const metadata = pageMetadata({
  title: es.publicPages.contact.title,
  description: es.publicPages.contact.subtitle,
  path: "/contact",
});

export default function ContactPage() {
  return <PublicShowcasePage page="contact" />;
}
