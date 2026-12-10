import { describe, expect, it, vi } from "vitest";
import { chatActivatedFor, createNexChatCall, groundNexChatReply, NEX_CHAT_AI } from "./nex-chat";
import { loadPrompt } from "./prompts";

const TENANT = "10000000-0000-4000-8000-000000000001";
const USER = "20000000-0000-4000-8000-000000000002";

describe("NEX chat AI pilot", () => {
  it("activates for only the configured tenant", () => {
    expect(chatActivatedFor({ NEX_AI_CHAT_TENANT: TENANT }, TENANT)).toBe(true);
    expect(chatActivatedFor({ NEX_AI_CHAT_TENANT: TENANT }, USER)).toBe(false);
    expect(chatActivatedFor({}, TENANT)).toBe(false);
  });

  it("uses only the active approved prompt with the registered model", () => {
    const reserve = vi.fn().mockResolvedValue(true);
    const settle = vi.fn().mockResolvedValue(null);
    const release = vi.fn().mockResolvedValue(true);
    const run = vi.fn();
    const call = createNexChatCall({
      store: { reserve, settle, release },
      tenantId: TENANT,
      requestedBy: USER,
      requestId: "30000000-0000-4000-8000-000000000003",
      messages: [{ role: "user", text: "Mi empresa está empezando" }],
      env: {},
      executor: { workersAi: { run }, gatewayId: "default" },
    });
    expect(NEX_CHAT_AI).toMatchObject({
      purposeId: "chat.reply",
      model: "gw-fast-1",
      timeoutMs: 60_000,
      outputCap: 700,
    });
    const prompt = loadPrompt(NEX_CHAT_AI.promptId);
    expect(prompt?.status).toBe("active");
    expect(call?.prompt.system).toBe(prompt?.instructions);
    expect(call?.prompt.user).toContain("Mi empresa está empezando");
    expect(run).not.toHaveBeenCalled();
  });

  it("replaces ungrounded Instagram advice with useful reply and follow-up steps", () => {
    const user = "Tengo una tienda pequeña y casi no convierto las consultas que llegan por Instagram. ¿Qué debería priorizar esta semana?";
    const badReply = "Prioriza corregir la respuesta automática de Instagram, ofrece un descuento del 10% por WhatsApp y sigue las consultas de los últimos 3 días; escribe después de 48 horas.";
    const reply = groundNexChatReply([{ role: "user", text: user }], badReply);

    expect(reply).toContain("atender mejor las consultas");
    expect(reply).toContain("retómala después");
    expect(reply).toContain("¿Qué estás buscando?");
    expect(reply).not.toMatch(/billetera|video|WhatsApp|descuento|48 horas|10%/i);
  });

  it("keeps grounded advice for the same Instagram question", () => {
    const user = "Tengo una tienda pequeña y casi no convierto las consultas que llegan por Instagram. ¿Qué debería priorizar esta semana?";
    const goodReply = "Responde cada consulta con una pregunta concreta y una recomendación clara. Si queda pendiente, haz seguimiento con un mensaje amable.";
    expect(groundNexChatReply([{ role: "user", text: user }], goodReply)).toBe(goodReply);
  });

  it("leaves other questions to the AI", () => {
    const user = "¿Qué video corto puedo crear para Instagram?";
    const generated = "Prueba un video breve que responda una pregunta frecuente.";
    expect(groundNexChatReply([{ role: "user", text: user }], generated)).toBe(generated);
  });
});
