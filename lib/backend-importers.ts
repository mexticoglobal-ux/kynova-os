// The boundary of the Backend Core, in one place, for the two architecture tests that keep it. The modules of the product never import the core: only the SERVER wiring listed here does,
// each file with exactly the parts of the core it may use. (lib/ai, lib/integrations/youtube, lib/db/core-clients.ts and the core itself keep their own long-standing exemptions.)
// Adding a line is an architecture decision: name the ADR or module document that allows it.

export const SERVER_CORE_IMPORTERS: Readonly<Record<string, readonly string[]>> = {
  // Creator Studio's background execution (ADR-0039, ADR-0040)
  "lib/creator-execution-queue.ts": ["env"],
  "lib/db/creator-executions-server.ts": ["env", "secrets"],
  // inbound WhatsApp webhook (docs/modules/whatsapp-entrada.md)
  "lib/integrations/whatsapp/credentials-server.ts": ["crypto", "secrets"],
  "lib/integrations/whatsapp/handler.ts": ["crypto"],
  "lib/integrations/whatsapp/provision-server.ts": ["crypto", "env", "secrets"],
  "lib/integrations/whatsapp/server.ts": ["env", "secrets"],
  "lib/integrations/whatsapp/sender-worker.ts": ["env", "secrets"],
  "lib/integrations/whatsapp/webhook.ts": ["crypto"],
  // collections of KYNOVA memberships (ADR-0041)
  "lib/integrations/makapay/server.ts": ["env", "secrets"],
  "lib/integrations/payments/checkout.ts": ["crypto"],
  "lib/integrations/payments/server.ts": ["env", "secrets"],
  "lib/integrations/payments/webhook-handler.ts": ["crypto"],
};

const EXEMPT = (path: string) =>
  path.startsWith("lib/backend/") ||
  path.startsWith("lib/ai/") ||
  path.startsWith("lib/integrations/youtube/") ||
  path === "lib/db/core-clients.ts";

/** Everything that breaks the boundary, as readable lines; empty when it holds. `files` are the non-test sources, with paths from the repository root. */
export function coreBoundaryViolations(files: readonly { path: string; code: string }[]): string[] {
  const out: string[] = [];
  const used = new Set<string>();
  for (const { path, code } of files) {
    if (EXEMPT(path)) continue;
    for (const [, part = ""] of code.matchAll(
      /(?:from\s+|import\(\s*)["']@\/lib\/backend\/?([\w/-]*)["']/g,
    )) {
      const allowed = SERVER_CORE_IMPORTERS[path];
      if (!allowed)
        out.push(
          `${path} imports the Backend Core (${part || "index"}) and is not server wiring on the list`,
        );
      else if (!allowed.includes(part))
        out.push(`${path} may not import ${part || "index"} from the Backend Core`);
      else used.add(`${path}:${part}`);
    }
  }
  for (const [path, parts] of Object.entries(SERVER_CORE_IMPORTERS))
    for (const part of parts)
      if (!used.has(`${path}:${part}`))
        out.push(`${path} is listed for ${part} and no longer imports it`);
  // none of the listed files may reach the browser
  for (const { path, code } of files) {
    if (!/^\s*(?:\/\/[^\n]*\n|\s)*["']use client["']/.test(code)) continue;
    for (const listed of Object.keys(SERVER_CORE_IMPORTERS))
      if (code.includes(`@/${listed.replace(/\.ts$/, "")}"`))
        out.push(`${path} is a client module and imports ${listed}`);
  }
  return out;
}
