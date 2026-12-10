import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntegrationsCenter } from "./IntegrationsCenter";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = (label: string) => {
  const card = screen.getByRole("heading", { name: label }).closest("li") as HTMLElement;
  fireEvent.click(within(card).getByRole("button", { name: "Administrar" }));
};

describe("IntegrationsCenter", () => {
  it("lists every provider and distinguishes WhatsApp setup from demo integrations", () => {
    render(<IntegrationsCenter />);
    expect(
      screen.getByText(
        /WhatsApp ya permite alta verificada; las demás integraciones siguen en demostración/,
      ),
    ).toBeTruthy();
    expect(screen.getAllByText("No conectado")).toHaveLength(13);
  });

  it("blocks activation until the configuration is complete, then activates and deactivates with an audit trail", () => {
    render(<IntegrationsCenter />);
    open("Stripe");
    const panel = screen.getByRole("region", { name: "Administrar Stripe" });
    expect(
      (within(panel).getByRole("button", { name: "Activar" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.change(within(panel).getAllByRole("textbox")[0], { target: { value: "Cobros" } });
    fireEvent.change(within(panel).getByRole("combobox", { name: /Modo/ }), {
      target: { value: "test" },
    });
    fireEvent.change(within(panel).getByPlaceholderText("secret:nombre"), {
      target: { value: "secret:stripe-main" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Guardar configuración" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Activar" }));
    expect(screen.getAllByText("Activo")).toHaveLength(1);
    expect(within(panel).getByText("demo · activate")).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "Desactivar" }));
    expect(within(panel).getByText("demo · deactivate")).toBeTruthy();
  });

  it("opens the server-verified WhatsApp setup instead of the generic demo permissions", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ memberships: [] }) })),
    );
    render(<IntegrationsCenter />);
    open("WhatsApp");
    expect(screen.getByRole("region", { name: "Configurar WhatsApp" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Conectar WhatsApp Cloud API" })).toBeTruthy();
    expect(screen.getByLabelText("Token de acceso de Meta")).toHaveAttribute("type", "password");
    expect(screen.getByText(/NEX guarda el token cifrado/)).toBeTruthy();
  });

  it("refuses to activate a provider whose API is still unknown", () => {
    render(<IntegrationsCenter />);
    open("MakaPay");
    const panel = screen.getByRole("region", { name: "Administrar MakaPay" });
    expect(
      (within(panel).getByRole("button", { name: "Activar" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(within(panel).getByText(/documentación técnica/)).toBeTruthy();
  });
});
