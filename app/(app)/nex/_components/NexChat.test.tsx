import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers/Providers";
import { SessionProvider } from "@/components/session/SessionProvider";
import { es } from "@/lib/i18n/messages/es";
import { NexChat } from "./NexChat";

const { askNex, apiFetch, errorMessage } = vi.hoisted(() => ({
  askNex: vi.fn(),
  apiFetch: vi.fn(),
  errorMessage: vi.fn((code: string) => `api-error:${code}`),
}));
vi.mock("@/lib/nex", () => ({ askNex }));
vi.mock("@/lib/api/client", () => ({ apiFetch, errorMessage }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
  }),
}));

const scrollIntoView = vi.fn();

function renderChat(backend = false) {
  const membership = {
    tenantId: "10000000-0000-4000-8000-000000000001",
    name: "Empresa de prueba",
    slug: null,
    role: "owner" as const,
  };
  return render(
    <Providers>
      <SessionProvider
        backend={
          backend
            ? {
                userId: "20000000-0000-4000-8000-000000000002",
                email: null,
                displayName: "Ana",
                memberships: [membership],
                active: membership,
              }
            : undefined
        }
      >
        <NexChat />
      </SessionProvider>
    </Providers>,
  );
}

function sendPrompt(prompt: string) {
  fireEvent.change(screen.getByLabelText(es.nex.placeholder), { target: { value: prompt } });
  fireEvent.click(screen.getByRole("button", { name: es.nex.send }));
}

beforeEach(() => {
  askNex.mockReset();
  apiFetch.mockReset();
  errorMessage.mockClear();
  scrollIntoView.mockReset();
  window.localStorage.clear();
  // jsdom implements neither scrollIntoView nor matchMedia.
  Element.prototype.scrollIntoView = scrollIntoView;
  window.matchMedia ??= vi.fn().mockReturnValue({
    matches: false,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

describe("NexChat", () => {
  it("D27: opening a conversation from the history scrolls to its latest message", async () => {
    const conversation = (id: string, title: string) => ({
      id,
      title,
      updatedAt: 1,
      messages: [
        { role: "user", text: `${title} pregunta` },
        { role: "nex", text: `${title} respuesta` },
      ],
    });
    window.localStorage.setItem(
      "kynova.nex.conversations",
      JSON.stringify([conversation("a", "Conversación A"), conversation("b", "Conversación B")]),
    );

    renderChat();
    expect(screen.getByText(es.nex.disclaimer)).toBeInTheDocument();
    const first = await screen.findByRole("button", { name: "Conversación A" });
    expect(scrollIntoView).not.toHaveBeenCalled();

    fireEvent.click(first);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());

    // Same message count as A: before the fix, switching did not trigger a scroll.
    scrollIntoView.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Conversación B" }));
    await screen.findByText("Conversación B respuesta");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });

  it("D28: a failed reply shows an error, invents no answer and lets the user retry", async () => {
    askNex.mockRejectedValueOnce(new Error("network"));
    renderChat();

    sendPrompt("¿Qué leads necesitan seguimiento?");

    expect(await screen.findByRole("alert")).toHaveTextContent(es.nex.error);
    expect(screen.queryByText(es.nex.simulatedReply)).not.toBeInTheDocument();
    // The thinking indicator leaves through an exit animation.
    await waitFor(() => expect(screen.queryByText(es.nex.thinking)).not.toBeInTheDocument());
    expect(screen.getByLabelText(es.nex.placeholder)).toHaveValue(
      "¿Qué leads necesitan seguimiento?",
    );
    expect(screen.getByRole("button", { name: es.nex.send })).toBeEnabled();

    askNex.mockResolvedValueOnce("Respuesta de reintento");
    fireEvent.click(screen.getByRole("button", { name: es.nex.send }));

    expect(await screen.findByText("Respuesta de reintento")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("uses the real API for a signed-in tenant and does not call the demo responder", async () => {
    apiFetch.mockImplementation((path: string) => {
      if (path === "/api/v1/nex/chat")
        return Promise.resolve({
          ok: true,
          data: { reply: "Empecemos por su objetivo principal." },
        });
      if (path.startsWith("/api/v1/conversations?"))
        return Promise.resolve({ ok: true, data: { conversations: [] } });
      if (path === "/api/v1/conversations")
        return Promise.resolve({ ok: true, data: { id: "50000000-0000-4000-8000-000000000005" } });
      return Promise.resolve({ ok: true, data: {} });
    });
    renderChat(true);

    sendPrompt("Ayúdame a ordenar mi negocio");
    await waitFor(() =>
      expect(apiFetch.mock.calls.some(([path]) => path === "/api/v1/nex/chat")).toBe(true),
    );
    expect(await screen.findByText("Empecemos por su objetivo principal.")).toBeInTheDocument();
    const chatCalls = () => apiFetch.mock.calls.filter(([path]) => path === "/api/v1/nex/chat");
    const firstBody = chatCalls()[0]?.[1]?.body;
    expect(firstBody).toMatchObject({ tenantId: "10000000-0000-4000-8000-000000000001" });
    expect(askNex).not.toHaveBeenCalled();
    expect(chatCalls()).toHaveLength(1);
    expect(firstBody.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.queryByText(es.nex.simulatedReply)).not.toBeInTheDocument();
    expect(screen.queryByText(es.nex.disclaimer)).not.toBeInTheDocument();
  });

  it("shows the real API failure reason for a signed-in tenant and keeps the prompt retryable", async () => {
    let resolveConversations!: (result: { ok: true; data: { conversations: [] } }) => void;
    const conversationsPending = new Promise<{ ok: true; data: { conversations: [] } }>(
      (resolve) => {
        resolveConversations = resolve;
      },
    );
    apiFetch.mockImplementation((path: string) => {
      if (path === "/api/v1/nex/chat")
        return Promise.resolve({ ok: false, error: "not_configured", status: 503 });
      if (path.startsWith("/api/v1/conversations?")) return conversationsPending;
      if (path === "/api/v1/conversations")
        return Promise.resolve({ ok: true, data: { id: "50000000-0000-4000-8000-000000000005" } });
      return Promise.resolve({ ok: true, data: {} });
    });
    renderChat(true);

    sendPrompt("Ayúdame a ordenar mi negocio");

    await waitFor(() =>
      expect(apiFetch.mock.calls.some(([path]) => path === "/api/v1/nex/chat")).toBe(true),
    );
    await waitFor(() => expect(errorMessage).toHaveBeenCalledWith("not_configured"));
    expect(await screen.findByRole("alert")).toHaveTextContent("api-error:not_configured");
    expect(screen.getByLabelText(es.nex.placeholder)).toHaveValue("Ayúdame a ordenar mi negocio");
    expect(askNex).not.toHaveBeenCalled();

    resolveConversations({ ok: true, data: { conversations: [] } });
    expect((await screen.findAllByText("Ayúdame a ordenar mi negocio")).length).toBeGreaterThan(0);
    expect(screen.getByRole("alert")).toHaveTextContent("api-error:not_configured");
  });
});
