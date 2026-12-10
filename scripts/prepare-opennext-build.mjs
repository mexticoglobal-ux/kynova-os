import { existsSync, unlinkSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// Next emits a middleware trace stub even when the app registers no middleware.
// OpenNext currently tries to bundle that stub from standalone output, where Next
// intentionally does not place it. With no middleware handlers, omit only the
// trace marker so OpenNext skips bundling a nonexistent middleware entrypoint.
const manifestPath = resolve(".next/server/middleware-manifest.json");
const tracePath = resolve(".next/server/middleware.js.nft.json");

if (existsSync(manifestPath) && existsSync(tracePath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const hasMiddleware =
    Object.keys(manifest.middleware ?? {}).length > 0 ||
    Object.keys(manifest.functions ?? {}).length > 0;

  if (!hasMiddleware) unlinkSync(tracePath);
}
