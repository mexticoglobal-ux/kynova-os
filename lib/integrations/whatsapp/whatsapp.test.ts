import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleWhatsappNotification,
  handleWhatsappVerification,
  type IngestStatus,
  type WhatsappDeps,
} from "./handler";
import { parseInboundTextEvents, validSignature } from "./webhook";

// Only FAKE secrets and fake numbers. No network, no database: the handlers run over injected dependencies, and `fetch` is made to fail so any outside call would show.
const APP_SECRET = "secreto-falso-de-la-app-0000";
const VERIFY_TOKEN = "token-falso-de-verificacion";
const KEY_A = "clave-falsa-empresa-a-0123456789abcdef";
const KEY_B = "clave-falsa-empresa-b-0123456789abcdef";
const NOW = "2026-12-01T15:00:00.000Z";
const BASE = "https://kynova.example.test/api/v1/inbound/whatsapp";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const sign = (body: string, secret = APP_SECRET) =>
  `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

type Msg = Record<string, unknown>;
const text = (id: string, body: string, from = "50688880000"): Msg => ({
  from,
  id,
  timestamp: "1764601200",
  type: "text",
  text: { body },
});
const notification = (messages: Msg[], extra: Record<string, unknown> = {}) => ({
  object: "whatsapp_business_account",
  entry: [
    {
      id: "100000000000001",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: { display_phone_number: "50622220000", phone_number_id: "109999999999999" },
            contacts: [{ profile: { name: "Persona de Prueba" }, wa_id: "50688880000" }],
            messages,
            ...extra,
          },
        },
      ],
    },
  ],
});

type Ingested = { keyHash: string; externalEventId: string; payload: unknown };
/** A stand-in for the database: it knows two companies by the hash of their key and deduplicates per company and external event, like `ingest_inbound_event`. */
function fakeDeps(over: Partial<WhatsappDeps> = {}) {
  const calls: Ingested[] = [];
  const seen = new Set<string>();
  const known = new Set([sha256(KEY_A), sha256(KEY_B)]);
  const deps: WhatsappDeps = {
    verifyAccount: async (keyHash, tokenHash) =>
      keyHash === sha256(KEY_A) && tokenHash === sha256(VERIFY_TOKEN),
    appSecret: async () => APP_SECRET,
    now: () => NOW,
    recordStatus: async () => "applied",
    ingest: async (input): Promise<IngestStatus> => {
      calls.push(input);
      if (!known.has(input.keyHash)) return "rejected";
      const id = `${input.keyHash}|${input.externalEventId}`;
      if (seen.has(id)) return "duplicate";
      seen.add(id);
      return "accepted";
    },
    ...over,
  };
  return { deps, calls };
}

const post = (
  body: string,
  { key = KEY_A, signature = sign(body), headers = {} as Record<string, string> } = {},
) =>
  new Request(`${BASE}${key ? `?key=${key}` : ""}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(signature ? { "x-hub-signature-256": signature } : {}),
      ...headers,
    },
    body,
  });
const get = (params: Record<string, string>, key = KEY_A) =>
  new Request(`${BASE}?${new URLSearchParams({ ...params, key })}`);

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(async () => {
    throw new Error("an outside call was made");
  });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  vi.unstubAllGlobals();
  expect(fetchSpy).not.toHaveBeenCalled();
});

describe("verification challenge (GET)", () => {
  it("echoes the challenge only for the right mode and token", async () => {
    const { deps } = fakeDeps();
    const response = await handleWhatsappVerification(
      get({
        "hub.mode": "subscribe",
        "hub.verify_token": VERIFY_TOKEN,
        "hub.challenge": "1158201444",
      }),
      deps,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("1158201444");
    expect(response.headers.get("content-type")).toContain("text/plain");
  });

  it("refuses a wrong token, a wrong mode, a missing token and a challenge that is not a plain value", async () => {
    const { deps } = fakeDeps();
    const attempts: Record<string, string>[] = [
      { "hub.mode": "subscribe", "hub.verify_token": "otro-token", "hub.challenge": "1" },
      { "hub.mode": "unsubscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "1" },
      { "hub.mode": "subscribe", "hub.challenge": "1" },
      {
        "hub.mode": "subscribe",
        "hub.verify_token": VERIFY_TOKEN,
        "hub.challenge": "<script>alert(1)</script>",
      },
      { "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN },
    ];
    for (const params of attempts) {
      const response = await handleWhatsappVerification(get(params), deps);
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain("script");
    }
  });

  it("verifies the per-company hashes and answers 503 when storage is unavailable", async () => {
    const verifyAccount = vi.fn<WhatsappDeps["verifyAccount"]>(async () => true);
    expect(
      (
        await handleWhatsappVerification(
          get({ "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "1" }),
          fakeDeps({ verifyAccount }).deps,
        )
      ).status,
    ).toBe(200);
    expect(verifyAccount).toHaveBeenCalledWith(sha256(KEY_A), sha256(VERIFY_TOKEN));
    expect(
      (
        await handleWhatsappVerification(
          get({ "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "1" }),
          fakeDeps({ verifyAccount: async () => null }).deps,
        )
      ).status,
    ).toBe(503);
  });
});

describe("signature (POST)", () => {
  const body = JSON.stringify(notification([text("wamid.AAA", "hola")]));

  it("refuses a signature made with another secret, a missing or malformed header and a tampered body, and stores nothing", async () => {
    const { deps, calls } = fakeDeps();
    for (const request of [
      post(body, { signature: sign(body, "otro-secreto") }),
      post(body, { signature: "" }),
      post(body, { signature: "sha256=zz" }),
      post(body, { signature: sign(body).replace("sha256=", "") }),
      post(`${body} `, { signature: sign(body) }),
    ]) {
      const response = await handleWhatsappNotification(request, deps);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "invalid_signature" });
    }
    expect(calls).toEqual([]);
  });

  it("checks the signature before the key: a caller without the secret cannot tell whether a key exists", async () => {
    const { deps, calls } = fakeDeps();
    const response = await handleWhatsappNotification(
      post(body, {
        key: "clave-inexistente-0123456789abcdef-xyz",
        signature: sign(body, "otro-secreto"),
      }),
      deps,
    );
    expect(response.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("validSignature accepts the right header in upper or lower case and rejects an empty secret", async () => {
    expect(await validSignature(body, sign(body), APP_SECRET)).toBe(true);
    expect(
      await validSignature(
        body,
        sign(body).toUpperCase().replace("SHA256=", "sha256="),
        APP_SECRET,
      ),
    ).toBe(true);
    expect(await validSignature(body, sign(body, ""), "")).toBe(false);
  });

  it("answers 503 when the app secret is not configured, and 413 for a body over the limit", async () => {
    expect(
      (await handleWhatsappNotification(post(body), fakeDeps({ appSecret: async () => null }).deps))
        .status,
    ).toBe(503);
    const big = JSON.stringify({ filler: "x".repeat(260_000) });
    expect((await handleWhatsappNotification(post(big), fakeDeps().deps)).status).toBe(413);
  });
});

describe("a valid text message", () => {
  it("is normalized and stored once, under the hash of the key and the message id", async () => {
    const { deps, calls } = fakeDeps();
    const body = JSON.stringify(
      notification([text("wamid.HBgL123", "  Hola, ¿tienen disponibilidad?  ")]),
    );
    const response = await handleWhatsappNotification(post(body), deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accepted: 1, duplicates: 0, ignored: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      keyHash: sha256(KEY_A),
      externalEventId: "wamid.HBgL123",
      payload: {
        provider: "whatsapp",
        externalEventId: "wamid.HBgL123",
        externalThreadId: "50688880000",
        sender: {
          kind: "whatsapp",
          providerScopedId: "50688880000",
          displayName: "Persona de Prueba",
        },
        receivedAt: NOW,
        sentAt: "2025-12-01T15:00:00.000Z",
        content: { type: "text", text: "Hola, ¿tienen disponibilidad?" },
        businessPhoneNumberId: "109999999999999",
      },
    });
  });

  it("never echoes the message, the number or the key in its answer, and the raw key never reaches the store", async () => {
    const { deps, calls } = fakeDeps();
    const body = JSON.stringify(notification([text("wamid.SECRETO", "contenido privado")]));
    const answer = await (await handleWhatsappNotification(post(body), deps)).text();
    for (const leaked of ["contenido privado", "50688880000", KEY_A, APP_SECRET])
      expect(answer).not.toContain(leaked);
    expect(JSON.stringify(calls)).not.toContain(KEY_A);
  });

  it("stores several messages of one notification, each under its own id", async () => {
    const { deps, calls } = fakeDeps();
    const body = JSON.stringify(notification([text("wamid.1", "uno"), text("wamid.2", "dos")]));
    expect(await (await handleWhatsappNotification(post(body), deps)).json()).toEqual({
      accepted: 2,
      duplicates: 0,
      ignored: 0,
    });
    expect(calls.map((call) => call.externalEventId)).toEqual(["wamid.1", "wamid.2"]);
  });

  it("stores no message for a delivery state or for what is not text", async () => {
    const { deps, calls } = fakeDeps();
    const body = JSON.stringify(
      notification(
        [
          {
            from: "50688880000",
            id: "wamid.IMG",
            timestamp: "1764601200",
            type: "image",
            image: { id: "m1" },
          },
        ],
        { statuses: [{ id: "wamid.OUT", status: "delivered" }] },
      ),
    );
    const response = await handleWhatsappNotification(post(body), deps);
    expect(await response.json()).toEqual({ accepted: 0, duplicates: 0, ignored: 1, statuses: 1 });
    expect(calls).toEqual([]);
  });
});

describe("delivery states of what was sent", () => {
  const states = (...statuses: unknown[]) => JSON.stringify(notification([], { statuses }));
  const failed = {
    id: "wamid.OUT2",
    status: "failed",
    recipient_id: "50688880000",
    errors: [{ code: 131047, title: "texto libre del proveedor" }],
  };

  it("records only the id, the state and Meta's numeric code, under the hash of the key", async () => {
    const recordStatus = vi.fn<WhatsappDeps["recordStatus"]>(async () => "applied");
    const response = await handleWhatsappNotification(
      post(states({ id: "wamid.OUT1", status: "delivered" }, failed)),
      fakeDeps({ recordStatus }).deps,
    );
    expect(await response.json()).toEqual({ accepted: 0, duplicates: 0, ignored: 0, statuses: 2 });
    expect(recordStatus.mock.calls.map(([input]) => input)).toEqual([
      {
        keyHash: sha256(KEY_A),
        event: { providerMessageId: "wamid.OUT1", status: "delivered", errorCode: null },
      },
      {
        keyHash: sha256(KEY_A),
        event: { providerMessageId: "wamid.OUT2", status: "failed", errorCode: "meta_131047" },
      },
    ]);
    expect(JSON.stringify(recordStatus.mock.calls)).not.toMatch(
      /texto libre|50688880000|clave-falsa/,
    );
  });

  it("ignores repeated, unknown and unreadable states and asks Meta to retry only when the database fails", async () => {
    const recordStatus = vi
      .fn<WhatsappDeps["recordStatus"]>()
      .mockResolvedValueOnce("ignored")
      .mockResolvedValueOnce("unknown");
    const body = states(
      { id: "wamid.A", status: "read" },
      { id: "wamid.B", status: "sent" },
      { id: "wamid.C", status: "warning" },
      { status: "read" },
    );
    expect(
      await (await handleWhatsappNotification(post(body), fakeDeps({ recordStatus }).deps)).json(),
    ).toEqual({ accepted: 0, duplicates: 0, ignored: 4, statuses: 0 });
    expect(recordStatus).toHaveBeenCalledTimes(2);
    const down = fakeDeps({
      recordStatus: async () => {
        throw new Error("base caída");
      },
    });
    expect((await handleWhatsappNotification(post(states(failed)), down.deps)).status).toBe(503);
  });

  it("records nothing without a valid signature and a known key", async () => {
    const recordStatus = vi.fn<WhatsappDeps["recordStatus"]>(async () => "rejected");
    const deps = fakeDeps({ recordStatus }).deps;
    expect(
      (
        await handleWhatsappNotification(
          post(states(failed), { signature: sign("otro cuerpo") }),
          deps,
        )
      ).status,
    ).toBe(401);
    expect((await handleWhatsappNotification(post(states(failed), { key: "" }), deps)).status).toBe(
      403,
    );
    expect(recordStatus).not.toHaveBeenCalled();
    expect((await handleWhatsappNotification(post(states(failed)), deps)).status).toBe(403);
  });
});

describe("deduplication per company and event", () => {
  it("a repeated delivery of the same event is reported as a duplicate and answers 200 so Meta stops retrying", async () => {
    const { deps, calls } = fakeDeps();
    const body = JSON.stringify(notification([text("wamid.REPE", "hola")]));
    expect(await (await handleWhatsappNotification(post(body), deps)).json()).toEqual({
      accepted: 1,
      duplicates: 0,
      ignored: 0,
    });
    const again = await handleWhatsappNotification(post(body), deps);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ accepted: 0, duplicates: 1, ignored: 0 });
    expect(calls).toHaveLength(2);
  });

  it("the same event id under another company's key is a different event", async () => {
    const { deps } = fakeDeps();
    const body = JSON.stringify(notification([text("wamid.MISMO", "hola")]));
    expect(
      await (await handleWhatsappNotification(post(body, { key: KEY_A }), deps)).json(),
    ).toMatchObject({ accepted: 1 });
    expect(
      await (await handleWhatsappNotification(post(body, { key: KEY_B }), deps)).json(),
    ).toMatchObject({ accepted: 1, duplicates: 0 });
    expect(
      await (await handleWhatsappNotification(post(body, { key: KEY_B }), deps)).json(),
    ).toMatchObject({ accepted: 0, duplicates: 1 });
  });
});

describe("keys and failures", () => {
  const body = JSON.stringify(notification([text("wamid.K", "hola")]));

  it("answers the same 403 for an unknown key and for a malformed or missing one; only the unknown one reaches the store", async () => {
    const { deps, calls } = fakeDeps();
    expect(
      (
        await handleWhatsappNotification(
          post(body, { key: "desconocida-0123456789abcdef-0123456789" }),
          deps,
        )
      ).status,
    ).toBe(403);
    expect((await handleWhatsappNotification(post(body, { key: "corta" }), deps)).status).toBe(403);
    expect((await handleWhatsappNotification(post(body, { key: "" }), deps)).status).toBe(403);
    expect(calls).toHaveLength(1);
  });

  it("answers 503 when the store fails, so Meta retries, and says nothing about why", async () => {
    const { deps } = fakeDeps({
      ingest: async () => {
        throw new Error("detalle interno");
      },
    });
    const response = await handleWhatsappNotification(post(body), deps);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("interno");
  });
});

describe("invalid payloads", () => {
  const signed = (raw: string) => post(raw);
  it("refuses with 400, validly signed but not a WhatsApp text notification, and stores nothing", async () => {
    const { deps, calls } = fakeDeps();
    const cases = [
      "esto no es json",
      JSON.stringify({ object: "page", entry: [] }),
      JSON.stringify({ object: "whatsapp_business_account", entry: [] }),
      JSON.stringify(
        notification([
          { from: "50688880000", id: "wamid.SIN", timestamp: "1764601200", type: "text", text: {} },
        ]),
      ),
      JSON.stringify(notification([text("wamid.VACIO", "   ")])),
      JSON.stringify(notification([text("id con espacios", "hola")])),
      JSON.stringify(notification([text("wamid.TEL", "hola", "no-es-un-numero")])),
      JSON.stringify({
        ...notification([text("wamid.X", "hola")]),
        entry: [
          { changes: [{ field: "messages", value: { messaging_product: "otro", messages: [] } }] },
        ],
      }),
      JSON.stringify(
        notification(Array.from({ length: 101 }, (_, index) => text(`wamid.${index}`, "hola"))),
      ),
    ];
    for (const raw of cases) {
      const response = await handleWhatsappNotification(signed(raw), deps);
      expect(response.status, raw.slice(0, 60)).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_payload" });
    }
    expect(calls).toEqual([]);
  });

  it("parseInboundTextEvents drops control characters and keeps only what a text message carries", () => {
    const parsed = parseInboundTextEvents(
      notification([text("wamid.C", "hola\u0000 mundo\u0007")]),
      NOW,
    );
    expect(parsed?.events[0]?.content.text).toBe("hola mundo");
    expect(Object.keys(parsed?.events[0] ?? {}).sort()).toEqual([
      "businessPhoneNumberId",
      "content",
      "externalEventId",
      "externalThreadId",
      "provider",
      "receivedAt",
      "sender",
      "sentAt",
    ]);
  });
});
