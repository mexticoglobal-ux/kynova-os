import { pageMetadata } from "@/lib/seo/metadata";
import { GuidedCreator } from "./_components/GuidedCreator";

export const metadata = pageMetadata({
  title: "Plan de canal con NEX",
  description:
    "Prototipo de demostración: del punto de partida a un paquete de canal revisado, en este navegador.",
  path: "/marketing/creator",
});

export default function GuidedCreatorPage() {
  return <GuidedCreator />;
}
