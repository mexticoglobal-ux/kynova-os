import dynamic from "next/dynamic";
import { site } from "@/config/site";
import { es } from "@/lib/i18n/messages/es";
import { PLANS as BILLING_PLANS } from "@/lib/contracts/platform/billing-catalog";
import { LandingHero } from "./_components/LandingHero";

// Below-the-fold sections ship in their own chunk (code splitting); they are still server-rendered.
const LandingSections = dynamic(() =>
  import("./_components/LandingSections").then((mod) => mod.LandingSections),
);

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      name: site.name,
      url: site.url,
      logo: `${site.url}/icon.svg`,
    },
    {
      "@type": "SoftwareApplication",
      name: site.product,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      description: es.landing.subtitle,
      url: site.url,
      offers: (["starter", "professional", "business"] as const).map((key) => {
        const plan = BILLING_PLANS.find((candidate) => candidate.id === key);
        const price = plan ? plan.monthlyMicros / 1_000_000 : null;
        return {
          "@type": "Offer",
          name: es.pricing.plans[key].name,
          price: price === null ? undefined : String(price),
          priceCurrency: "USD",
          ...(key === "business" && price !== null
            ? { description: `Desde US$${price.toLocaleString("es-CR")} al mes` }
            : {}),
        };
      }),
    },
  ],
};

export default function LandingPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <LandingHero />
      <LandingSections />
    </>
  );
}
