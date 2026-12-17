import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiClient from "@/lib/api/client";
import { CustomerInbox } from "./CustomerInbox";

const state = vi.hoisted(() => ({ tenantId: "company-1", fetch: vi.fn() }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({ mode: "backend", tenantId: state.tenantId, can: () => true }),
}));
vi.mock("@/lib/api/client", async (original) => ({
  ...(await original<typeof ApiClient>()),
  apiFetch: state.fetch,
}));

// Every request stays open until the test answers it, so the order of the answers is the test's to choose. Nothing leaves the process.
type Pending = {
  path: string;
  body: unknown;
  answer: (result: ApiClient.ApiResult<unknown>) => Promise<void>;
  done: boolean;
};
let requests: Pending[] = [];
const conversation = (id: string, name: string) => ({
  id,
  kind: "contact",
  title: null,
  status: "open",
  mode: "guided",
  contactId: id,
  contactName: name,
  leadId: null,
  lastMessageAt: "2026-12-04T10:00:00.000Z",
  startedAt: "2026-12-04T09:00:00.000Z",
});
const LIST = [conversation("a", "Ana"), conversation("b", "Bruno")];
const message = (body: string) => ({
  id: body.slice(0, 20),
  createdAt: "2026-12-04T10:00:00.000Z",
  direction: "in",
  senderKind: "contact",
  contentType: "text",
  body,
  payload: {},
  deliveryStatus: "sent",
});
const good = (data: unknown): ApiClient.ApiResult<unknown> => ({ ok: true, data });
const refused = (error: string): ApiClient.ApiResult<unknown> => ({
  ok: false,
  error,
  status: 409,
});
const history = (...bodies: string[]) => good({ messages: bodies.map(message) });
const messageHistory = (...messages: Record<string, unknown>[]) => good({ messages });
const draft = (reply: string, basedOnMessageId = "Hola, soy Ana", conversationId = "a") =>
  good({
    conversationId,
    basedOnMessageId: basedOnMessageId.slice(0, 20),
    source: "rules",
    reason: "not_configured",
    result: { reply, requiresHumanApproval: true },
  });

/** An unanswered request whose path contains `part`: the oldest one, or the one at `position`. */
function pending(part: string, position = 0): Pending {
  const found = requests.filter((item) => !item.done && item.path.includes(part))[position];
  if (!found) throw new Error(`no pending request for ${part}`);
  return found;
}
/** Answers the list requests that are waiting (the inbox reads the list again when a conversation is opened). */
async function answerLists(list = LIST) {
  for (const item of requests.filter((entry) => !entry.done && entry.path.includes("kind=contact")))
    await item.answer(good({ conversations: list }));
}
const open = async (name: string) => {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));
  await answerLists();
};
const prepare = () =>
  fireEvent.click(screen.getByRole("button", { name: "Preparar respuesta con NEX" }));
const thread = () => within(screen.getByRole("list", { name: "Historial de mensajes" }));
const start = async () => {
  const view = render(<CustomerInbox />);
  await answerLists();
  return view;
};

beforeEach(() => {
  requests = [];
  state.tenantId = "company-1";
  state.fetch.mockReset().mockImplementation(
    (path: string, options?: { body?: unknown }) =>
      new Promise((resolve) => {
        const item: Pending = {
          path,
          body: options?.body,
          done: false,
          answer: async (result) => {
            item.done = true;
            await act(async () => {
              resolve(result);
            });
          },
        };
        requests.push(item);
      }),
  );
});
afterEach(cleanup);

describe("customer inbox: answers that arrive late", () => {
  it("never puts one customer's history under another when the first request answers last", async () => {
    await start();
    await open("Ana");
    const anaHistory = pending("/a/messages");
    await open("Bruno");
    await pending("/b/messages").answer(history("Soy Bruno"));
    await anaHistory.answer(history("Secreto de Ana"));
    expect(thread().getByText("Soy Bruno")).toBeInTheDocument();
    expect(screen.queryByText("Secreto de Ana")).not.toBeInTheDocument();
  });

  it("keeps only the newest answer after leaving a conversation and coming back to it", async () => {
    await start();
    await open("Ana");
    const first = pending("/a/messages");
    await open("Bruno");
    await open("Ana");
    await pending("/a/messages", 1).answer(history("Historial nuevo"));
    await first.answer(history("Historial viejo"));
    expect(thread().getByText("Historial nuevo")).toBeInTheDocument();
    expect(screen.queryByText("Historial viejo")).not.toBeInTheDocument();
  });

  it("drops the draft prepared for the customer that is no longer open", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    prepare();
    const anaDraft = pending("/a/reply-draft");
    await open("Bruno");
    await pending("/b/messages").answer(history("Soy Bruno"));
    expect(screen.getByRole("button", { name: "Preparar respuesta con NEX" })).toBeEnabled();
    await anaDraft.answer(draft("Respuesta para Ana"));
    expect(screen.queryByText("Respuesta para Ana")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Borrador de NEX" })).not.toBeInTheDocument();
  });

  it("lets a late draft neither end nor replace the one being prepared for the open customer", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    prepare();
    const anaDraft = pending("/a/reply-draft");
    await open("Bruno");
    await pending("/b/messages").answer(history("Soy Bruno"));
    prepare();
    await anaDraft.answer(draft("Respuesta para Ana"));
    expect(screen.getByRole("button", { name: "Preparando…" })).toBeDisabled();
    await pending("/b/reply-draft").answer(draft("Respuesta para Bruno", "Soy Bruno", "b"));
    expect(
      within(screen.getByRole("region", { name: "Borrador de NEX" })).getByText(
        "Respuesta para Bruno",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Respuesta para Ana")).not.toBeInTheDocument();
  });

  it("does not show another customer's late errors", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    prepare();
    const anaDraft = pending("/a/reply-draft");
    await open("Ana"); // reads Ana's history again, and that answer will be late too
    const anaHistory = pending("/a/messages");
    await open("Bruno");
    await pending("/b/messages").answer(history("Soy Bruno"));
    await anaHistory.answer(refused("not_found"));
    await anaDraft.answer(refused("message_too_long"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("closes a conversation that left the list and ignores what was still loading for it", async () => {
    await start();
    await open("Ana");
    const anaHistory = pending("/a/messages");
    fireEvent.click(screen.getByRole("button", { name: "Actualizar" }));
    await answerLists(LIST.slice(1));
    await answerLists(LIST.slice(1));
    await anaHistory.answer(history("Secreto de Ana"));
    expect(screen.getByText("Elige una conversación")).toBeInTheDocument();
    expect(screen.queryByText("Secreto de Ana")).not.toBeInTheDocument();
  });

  it("ignores an older list that arrives after a newer one", async () => {
    await start();
    fireEvent.click(screen.getByRole("button", { name: "Actualizar" }));
    const older = pending("kind=contact");
    fireEvent.click(screen.getByRole("button", { name: "Actualizar" }));
    const newer = pending("kind=contact", 1);
    await newer.answer(good({ conversations: [conversation("c", "Carla")] }));
    await older.answer(good({ conversations: LIST }));
    expect(screen.getByRole("button", { name: /Carla/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ana/ })).not.toBeInTheDocument();
  });

  it("starts empty for another company and never receives what the previous one was loading", async () => {
    const view = await start();
    await open("Ana");
    const anaHistory = pending("/a/messages");
    state.tenantId = "company-2";
    view.rerender(<CustomerInbox />);
    await answerLists([conversation("z", "Zoe")]);
    await anaHistory.answer(history("Secreto de Ana"));
    expect(screen.getByRole("button", { name: /Zoe/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ana/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Secreto de Ana")).not.toBeInTheDocument();
  });
});

describe("customer inbox: why there is no draft", () => {
  const LONG = `Inicio del pedido ${"x".repeat(1_300)} fin del pedido`;

  it("says a message is too long, keeps the whole text on screen and sends nothing", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history(LONG));
    prepare();
    await pending("/a/reply-draft").answer(refused("message_too_long"));
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("supera los 1200 caracteres");
    expect(alert).toHaveTextContent("no se envió nada");
    expect(alert).not.toHaveTextContent(/pendiente|No pudimos conectar/);
    expect(thread().getByText(LONG)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Borrador de NEX" })).not.toBeInTheDocument();
    // the only write the screen ever asked for is the draft itself: no message was posted
    expect(requests.filter((item) => item.body !== undefined).map((item) => item.path)).toEqual([
      "/api/v1/conversations/a/reply-draft",
    ]);
  });

  it("explains a persistent WhatsApp opt-out without showing a generic connection error", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("No más mensajes"));
    prepare();
    await pending("/a/reply-draft").answer(refused("customer_opted_out"));

    expect(screen.getByRole("alert")).toHaveTextContent("El cliente pidió que no le escribamos");
    expect(screen.getByRole("alert")).not.toHaveTextContent("No pudimos conectar");
    expect(button()).toBeDisabled();
    expect(screen.queryByRole("region", { name: "Borrador de NEX" })).not.toBeInTheDocument();
  });

  it("says nothing is pending with its own sentence, not as a connection failure", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola"));
    prepare();
    await pending("/a/reply-draft").answer(refused("no_pending_customer_message"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No hay un mensaje de texto del cliente pendiente de respuesta",
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent(/caracteres|No pudimos conectar/);
  });
});

const anaIn = (status: string) => ({ ...conversation("a", "Ana"), status });
const drafts = () => requests.filter((item) => item.path.includes("/reply-draft"));
const draftRegion = () => within(screen.getByRole("region", { name: "Borrador de NEX" }));
const button = () =>
  screen.getByRole("button", { name: /Preparar respuesta con NEX|Preparando…|Borrador listo/ });
const ready = async () => {
  await start();
  await open("Ana");
  await pending("/a/messages").answer(history("Hola, soy Ana"));
  prepare();
  await pending("/a/reply-draft").answer(draft("Respuesta para Ana"));
};

describe("customer inbox: conversations NEX does not draft for", () => {
  it.each([
    ["closed", "Cerrada", "Esta conversación está cerrada"],
    ["handed_off", "En manos de una persona", "en manos de una persona del equipo"],
    ["quarantined", "Retenida para revisión", "retenida para revisión"],
  ])(
    "states a %s conversation plainly, keeps its history and asks for no draft",
    async (status, label, notice) => {
      const list = [anaIn(status)];
      render(<CustomerInbox />);
      await answerLists(list);
      expect(screen.getByRole("button", { name: /Ana/ })).toHaveTextContent(label);
      fireEvent.click(screen.getByRole("button", { name: /Ana/ }));
      await answerLists(list);
      await pending("/a/messages").answer(history("Hola, soy Ana"));
      expect(screen.getByRole("status")).toHaveTextContent(notice);
      expect(screen.queryByRole("button", { name: /Preparar respuesta/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(thread().getByText("Hola, soy Ana")).toBeInTheDocument();
      expect(drafts()).toHaveLength(0);
    },
  );

  it("explains a refusal when the state changed after the list was read, then shows the new state", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    prepare();
    await pending("/a/reply-draft").answer(refused("conversation_unavailable"));
    expect(screen.getByRole("alert")).toHaveTextContent("ya no admite borradores");
    expect(screen.getByRole("alert")).not.toHaveTextContent("No pudimos conectar");
    await answerLists([anaIn("handed_off"), ...LIST.slice(1)]);
    expect(screen.getByRole("status")).toHaveTextContent("en manos de una persona del equipo");
    expect(screen.getByRole("alert")).toHaveTextContent("ya no admite borradores");
    expect(screen.queryByRole("button", { name: /Preparar respuesta/ })).not.toBeInTheDocument();
  });

  it("still drafts for a conversation that is waiting", async () => {
    const list = [anaIn("waiting")];
    render(<CustomerInbox />);
    await answerLists(list);
    expect(screen.getByRole("button", { name: /Ana/ })).toHaveTextContent("En espera");
    fireEvent.click(screen.getByRole("button", { name: /Ana/ }));
    await answerLists(list);
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    expect(button()).toBeEnabled();
  });
});

describe("customer inbox: one draft request per message", () => {
  it("requires approval before adding a response to the queue and never claims it was sent", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    prepare();
    await pending("/a/reply-draft").answer(draft("Respuesta para Ana"));
    fireEvent.click(screen.getByRole("button", { name: "Solicitar aprobación humana" }));
    const request = pending("/a/reply-approval");
    expect(request.body).toEqual({
      tenantId: "company-1",
      expectedInboundMessageId: "Hola, soy Ana",
      text: "Respuesta para Ana",
    });
    await request.answer(
      good({ approvalRequestId: "approval-1", status: "pending_human_approval", sent: false }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Pendiente de aprobación humana");
    fireEvent.click(screen.getByRole("button", { name: "Aprobar y poner en cola" }));
    await pending("/customer-reply").answer(
      good({ status: "approved_queued_not_sent", sent: false }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Aprobada y en cola");
    expect(screen.getByRole("status")).toHaveTextContent("No se envió");
  });

  it("keeps a ready draft and asks nothing on a second click", async () => {
    await ready();
    expect(button()).toHaveTextContent("Borrador listo");
    expect(button()).toBeDisabled();
    fireEvent.click(button());
    expect(drafts()).toHaveLength(1);
    expect(draftRegion().getByText("Respuesta para Ana")).toBeInTheDocument();
  });

  it("sends one request for two clicks while it is being prepared", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    prepare();
    fireEvent.click(button());
    expect(drafts()).toHaveLength(1);
    expect(button()).toHaveTextContent("Preparando…");
  });

  it("keeps the draft, ready or on its way, when the open conversation is clicked again", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    prepare();
    await open("Ana");
    expect(button()).toHaveTextContent("Preparando…");
    await pending("/a/reply-draft").answer(draft("Respuesta para Ana"));
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    await open("Ana");
    expect(draftRegion().getByText("Respuesta para Ana")).toBeInTheDocument();
    expect(thread().getByText("Hola, soy Ana")).toBeInTheDocument();
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    expect(draftRegion().getByText("Respuesta para Ana")).toBeInTheDocument();
    expect(drafts()).toHaveLength(1);
  });

  it("brings the draft back after visiting another customer, even if it arrived meanwhile", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    prepare();
    await open("Bruno");
    await pending("/b/messages").answer(history("Soy Bruno"));
    await pending("/a/reply-draft").answer(draft("Respuesta para Ana"));
    expect(screen.queryByText("Respuesta para Ana")).not.toBeInTheDocument();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    expect(draftRegion().getByText("Respuesta para Ana")).toBeInTheDocument();
    expect(button()).toBeDisabled();
    expect(drafts()).toHaveLength(1);
  });

  it("allows a new request once a new message arrives, and ignores the answer meant for the old one", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    prepare();
    const old = pending("/a/reply-draft");
    fireEvent.click(screen.getByRole("button", { name: "Actualizar" }));
    await answerLists();
    await pending("/a/messages").answer(history("Hola, soy Ana", "¿Siguen ahí?"));
    expect(button()).toBeEnabled();
    prepare();
    await old.answer(refused("unavailable"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(button()).toHaveTextContent("Preparando…");
    await pending("/a/reply-draft").answer(draft("Respuesta al segundo mensaje", "¿Siguen ahí?"));
    expect(draftRegion().getByText("Respuesta al segundo mensaje")).toBeInTheDocument();
    expect(drafts()).toHaveLength(2);
  });

  it("discards a server draft based on a message the inbox has not loaded yet", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    prepare();
    await pending("/a/reply-draft").answer(draft("Respuesta al mensaje nuevo", "Mensaje nuevo"));
    await pending("/a/messages").answer(history("Hola, soy Ana", "Mensaje nuevo"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Llegó otro mensaje mientras NEX preparaba la respuesta",
    );
    expect(screen.queryByRole("region", { name: "Borrador de NEX" })).not.toBeInTheDocument();
    expect(button()).toBeEnabled();
  });

  it("lets a failed request be tried again", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    prepare();
    await pending("/a/reply-draft").answer(refused("unavailable"));
    expect(button()).toBeEnabled();
    prepare();
    expect(drafts()).toHaveLength(2);
  });

  it("asks for nothing before the history has arrived", async () => {
    await start();
    await open("Ana");
    expect(button()).toBeDisabled();
  });
});

describe("customer inbox: failed WhatsApp delivery", () => {
  const outbound = (errorCode: string | null) => ({
    id: "outbound-1",
    createdAt: "2026-12-04T10:01:00.000Z",
    direction: "out",
    senderKind: "nex",
    contentType: "text",
    body: "Respuesta anterior",
    payload: {},
    deliveryStatus: "failed",
    customerReply: true,
    errorCode,
  });

  it("allows a fresh draft after a confirmed no-send, which will need a new human approval", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(
      messageHistory(message("Hola, soy Ana"), outbound("provider_rejected")),
    );

    expect(thread().getByText(/No se completó el envío/)).toBeInTheDocument();
    expect(button()).toBeEnabled();
    prepare();
    expect(pending("/a/reply-draft").path).toBe("/api/v1/conversations/a/reply-draft");
  });

  it("blocks a new draft when the prior send outcome is unknown or has no safe error code", async () => {
    for (const code of ["outcome_unknown", null]) {
      cleanup();
      requests = [];
      await start();
      await open("Ana");
      await pending("/a/messages").answer(messageHistory(message("Hola, soy Ana"), outbound(code)));

      expect(thread().getByText(/Resultado de envío no confirmado/)).toBeInTheDocument();
      expect(button()).toBeDisabled();
      expect(requests.filter((item) => item.path.endsWith("/reply-draft"))).toHaveLength(0);
    }
  });

  it.each(["conversation_unavailable", "window_expired", "whatsapp_not_ready"])(
    "does not invite another draft after %s",
    async (code) => {
      await start();
      await open("Ana");
      await pending("/a/messages").answer(messageHistory(message("Hola, soy Ana"), outbound(code)));
      expect(button()).toBeDisabled();
      expect(requests.filter((item) => item.path.endsWith("/reply-draft"))).toHaveLength(0);
    },
  );
});

const approvals = () => requests.filter((item) => item.path.includes("/reply-approval"));
const decisions = () => requests.filter((item) => item.path.includes("/customer-reply"));
const askApproval = () =>
  fireEvent.click(screen.getByRole("button", { name: /Solicitar aprobación humana|Solicitando…/ }));
const approve = () =>
  fireEvent.click(screen.getByRole("button", { name: /Aprobar y poner en cola|Aprobando…/ }));
const replyBox = () => screen.getByRole("textbox", { name: "Respuesta para el cliente" });
const accepted = (approvalRequestId: string) =>
  good({ approvalRequestId, status: "pending_human_approval", sent: false });
const noDraftOnScreen = () =>
  expect(screen.queryByRole("region", { name: "Borrador de NEX" })).not.toBeInTheDocument();
/** Presses "Actualizar" and answers with the given history. */
const update = async (...bodies: string[]) => {
  fireEvent.click(screen.getByRole("button", { name: "Actualizar" }));
  await answerLists();
  await pending("/a/messages").answer(history(...bodies));
};
const pendingApproval = async () => {
  await ready();
  askApproval();
  await pending("/a/reply-approval").answer(accepted("approval-1"));
};
const draftSecond = async () => {
  prepare();
  await pending("/a/reply-draft").answer(draft("Respuesta al segundo", "¿Siguen ahí?"));
};

describe("customer inbox: approval is tied to the exact message the server answered", () => {
  it("stops offering approval when the server reports the per-message retry limit", async () => {
    await ready();
    askApproval();
    await pending("/a/reply-approval").answer(refused("reply_retry_limit"));
    await pending("/a/messages").answer(history("Hola, soy Ana"));

    expect(screen.getByRole("alert")).toHaveTextContent("alcanzó el límite");
    expect(screen.getByRole("status")).toHaveTextContent("Se alcanzó el límite de aprobaciones");
    expect(screen.queryByRole("button", { name: "Solicitar aprobación humana" })).toBeNull();
    expect(approvals()).toHaveLength(1);
  });

  it("sends the message id the server returned with the draft, and decides the request the server created", async () => {
    await ready();
    fireEvent.change(replyBox(), { target: { value: "  Texto revisado  " } });
    askApproval();
    expect(pending("/a/reply-approval").body).toEqual({
      tenantId: "company-1",
      expectedInboundMessageId: "Hola, soy Ana",
      text: "Texto revisado",
    });
    await pending("/a/reply-approval").answer(accepted("approval-from-server"));
    approve();
    expect(pending("/customer-reply").path).toBe(
      "/api/v1/approvals/approval-from-server/customer-reply",
    );
  });

  it("offers no approval of an older draft once a new message is on screen", async () => {
    await pendingApproval();
    await update("Hola, soy Ana", "¿Siguen ahí?");
    noDraftOnScreen();
    expect(
      screen.queryByRole("button", { name: /Aprobar y poner en cola/ }),
    ).not.toBeInTheDocument();
    expect(decisions()).toHaveLength(0);
  });

  it.each(["approve", "request"])(
    "reads the thread again when the server refuses to %s because it changed, and drops the old draft",
    async (step) => {
      if (step === "approve") {
        await pendingApproval();
        approve();
        await pending("/customer-reply").answer(refused("invalid"));
      } else {
        await ready();
        askApproval();
        await pending("/a/reply-approval").answer(refused("invalid"));
      }
      await pending("/a/messages").answer(history("Hola, soy Ana", "¿Siguen ahí?"));
      noDraftOnScreen();
      expect(screen.getByRole("alert")).toHaveTextContent("No se envió nada");
      expect(screen.getByRole("alert")).not.toHaveTextContent("Revisa los datos");
      expect(button()).toBeEnabled();
    },
  );

  it("keeps the edited text when the refusal is not a new message", async () => {
    await ready();
    fireEvent.change(replyBox(), { target: { value: "Texto revisado" } });
    askApproval();
    await pending("/a/reply-approval").answer(refused("invalid"));
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    expect(replyBox()).toHaveValue("Texto revisado");
    expect(screen.getByRole("alert")).toHaveTextContent("ventana de 24 horas");
  });

  it("claims no refresh that failed, and allows nothing against the outdated thread until one succeeds", async () => {
    await start();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    prepare();
    await pending("/a/reply-draft").answer(draft("Respuesta al mensaje nuevo", "Mensaje nuevo"));
    await pending("/a/messages").answer(refused("unavailable"));
    expect(screen.getByRole("alert")).not.toHaveTextContent("Actualicé el historial");
    expect(screen.getByRole("alert")).toHaveTextContent("Pulsa Actualizar");
    expect(button()).toBeDisabled();
    await update("Hola, soy Ana", "Mensaje nuevo");
    expect(button()).toBeEnabled();
  });
});

describe("customer inbox: approval answers that arrive late or twice", () => {
  it("sends one approval request and one decision however many clicks", async () => {
    await ready();
    askApproval();
    askApproval();
    expect(approvals()).toHaveLength(1);
    expect(replyBox()).toBeDisabled();
    await pending("/a/reply-approval").answer(accepted("approval-1"));
    approve();
    approve();
    expect(decisions()).toHaveLength(1);
  });

  it("remembers a request answered while another customer was open", async () => {
    await ready();
    askApproval();
    await open("Bruno");
    await pending("/b/messages").answer(history("Soy Bruno"));
    await pending("/a/reply-approval").answer(accepted("approval-1"));
    expect(screen.queryByText(/Pendiente de aprobación/)).not.toBeInTheDocument();
    await open("Ana");
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    expect(screen.getByRole("status")).toHaveTextContent("Pendiente de aprobación humana");
    expect(approvals()).toHaveLength(1);
  });

  it.each(["answers", "fails"])(
    "keeps what was written for the new message when the old approval request %s late",
    async (outcome) => {
      await ready();
      askApproval();
      const old = pending("/a/reply-approval");
      await update("Hola, soy Ana", "¿Siguen ahí?");
      await draftSecond();
      fireEvent.change(replyBox(), { target: { value: "Escrito para el segundo" } });
      await old.answer(outcome === "answers" ? accepted("approval-old") : refused("invalid"));
      expect(replyBox()).toHaveValue("Escrito para el segundo");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("keeps the new message's pending approval when the old decision answers late", async () => {
    await pendingApproval();
    approve();
    const old = pending("/customer-reply");
    await update("Hola, soy Ana", "¿Siguen ahí?");
    await draftSecond();
    askApproval();
    await pending("/a/reply-approval").answer(accepted("approval-2"));
    await old.answer(good({ status: "expired", sent: false }));
    expect(screen.getByRole("status")).toHaveTextContent("Pendiente de aprobación humana");
    approve();
    expect(pending("/customer-reply").path).toContain("approval-2");
  });

  it("does not call an unknown decision answer expired", async () => {
    await pendingApproval();
    approve();
    await pending("/customer-reply").answer(good({ status: "something_else", sent: false }));
    await pending("/a/messages").answer(history("Hola, soy Ana"));
    expect(screen.queryByText(/La aprobación venció/)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("No pudimos confirmar");
  });
});

describe("customer inbox: nothing looks sent", () => {
  it("labels a queued reply in the history as queued and not sent", async () => {
    await start();
    await open("Ana");
    const queued = {
      ...message("Respuesta aprobada"),
      direction: "out",
      senderKind: "nex",
      deliveryStatus: "queued",
    };
    await pending("/a/messages").answer(good({ messages: [message("Hola, soy Ana"), queued] }));
    expect(thread().getByText("Respuesta aprobada").closest("li")).toHaveTextContent(
      "En cola, todavía no enviado",
    );
    expect(thread().getByText("Hola, soy Ana").closest("li")).not.toHaveTextContent("En cola");
  });

  it.each(["waiting", "handed_off", "closed"])(
    "offers no approval for a draft once the conversation is %s",
    async (status) => {
      await ready();
      fireEvent.click(screen.getByRole("button", { name: "Actualizar" }));
      await answerLists([anaIn(status), ...LIST.slice(1)]);
      await pending("/a/messages").answer(history("Hola, soy Ana"));
      expect(screen.getByRole("button", { name: "Solicitar aprobación humana" })).toBeDisabled();
      expect(
        screen.getByText(/solo se puede pedir y decidir con la conversación abierta/),
      ).toBeInTheDocument();
    },
  );
});
