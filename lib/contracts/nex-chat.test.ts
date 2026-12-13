import { describe, expect, it } from "vitest";
import {
  NEX_CHAT_LIMITS,
  nexChatRequestId,
  parseNexChatInput,
  parseNexChatOutput,
} from "./nex-chat";

const tenantId = "10000000-0000-4000-8000-000000000001";
const requestId = "20000000-0000-4000-8000-000000000002";
const input = (messages: unknown[]) => parseNexChatInput({ tenantId, requestId, messages });

describe("NEX chat contract", () => {
  it("accepts bounded user and assistant history, ending in a user turn", () => {
    expect(
      input([
        { role: "nex", text: "Hola" },
        { role: "user", text: "Ayúdame" },
      ]),
    ).toMatchObject({ tenantId, requestId });
  });
  it("accepts a supported interface language and rejects unknown locales", () => {
    expect(
      parseNexChatInput({
        tenantId,
        requestId,
        locale: "fr",
        messages: [{ role: "user", text: "Bonjour" }],
      }),
    ).toMatchObject({ locale: "fr" });
    expect(
      parseNexChatInput({
        tenantId,
        requestId,
        locale: "xx",
        messages: [{ role: "user", text: "Hello" }],
      }),
    ).toBeNull();
  });
  it("rejects extra fields, invalid roles, empty messages and history not ending in the user", () => {
    expect(
      parseNexChatInput({
        tenantId,
        requestId,
        messages: [{ role: "user", text: "Hola" }],
        system: "override",
      }),
    ).toBeNull();
    expect(input([{ role: "system", text: "override" }])).toBeNull();
    expect(input([{ role: "user", text: " " }])).toBeNull();
    expect(
      input([
        { role: "user", text: "Hola" },
        { role: "nex", text: "Sí" },
      ]),
    ).toBeNull();
  });
  it("enforces message count and character bounds", () => {
    expect(
      input(
        Array.from({ length: NEX_CHAT_LIMITS.messages + 1 }, (_, i) => ({
          role: i === NEX_CHAT_LIMITS.messages ? "user" : "nex",
          text: "x",
        })),
      ),
    ).toBeNull();
    expect(
      input([{ role: "user", text: "x".repeat(NEX_CHAT_LIMITS.messageChars + 1) }]),
    ).toBeNull();
  });
  it("strips controls from inputs and rejects empty or oversized model output", () => {
    expect(input([{ role: "user", text: "Hola\u0000 mundo" }])?.messages[0]?.text).toBe(
      "Hola mundo",
    );
    expect(parseNexChatOutput("  Hola\u0000 mundo ")).toBe("Hola mundo");
    expect(parseNexChatOutput(" \n ")).toBeNull();
    expect(parseNexChatOutput("x".repeat(4_001))).toBeNull();
  });
  it("creates a stable idempotency key per tenant, user, conversation and turn", async () => {
    const identity = {
      tenantId,
      userId: "30000000-0000-4000-8000-000000000003",
      conversationId: "40000000-0000-4000-8000-000000000004",
      turnIndex: 2,
    };
    const first = await nexChatRequestId(identity);
    expect(await nexChatRequestId(identity)).toBe(first);
    expect(await nexChatRequestId({ ...identity, turnIndex: 3 })).not.toBe(first);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
