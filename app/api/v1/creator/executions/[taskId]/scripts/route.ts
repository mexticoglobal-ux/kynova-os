import { api, fail } from "@/lib/api/handler";

export const dynamic = "force-dynamic";

// Script generation is owned by the durable queue consumer. Keeping this endpoint closed avoids a
// browser request racing the worker and competing for the same idempotent AI reservation.
export const POST = api(async () => fail("background_execution_only", 409));
