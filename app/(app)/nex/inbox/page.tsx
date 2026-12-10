import { pageMetadata } from "@/lib/seo/metadata";
import { CustomerInbox } from "../_components/CustomerInbox";

export const metadata = pageMetadata({
  title: "Bandeja de clientes · NEX",
  description: "Revisa conversaciones de clientes y prepara respuestas con NEX.",
  path: "/nex/inbox",
});

export default function NexInboxPage() {
  return <CustomerInbox />;
}
