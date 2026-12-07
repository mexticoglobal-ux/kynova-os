import { PublicShowcasePage } from "@/components/public/PublicShowcasePage";
import { es } from "@/lib/i18n/messages/es";
import { pageMetadata } from "@/lib/seo/metadata";

export const metadata = pageMetadata({
  title: es.publicPages.marketplace.title,
  description: es.publicPages.marketplace.subtitle,
  path: "/marketplace",
});

export default function MarketplacePage() {
  return <PublicShowcasePage page="marketplace" />;
}
