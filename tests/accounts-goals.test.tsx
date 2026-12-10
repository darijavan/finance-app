// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendJSON: vi.fn().mockResolvedValue({ ok: true }),
  context: {
    settings: { currency: "ILS", currency_symbol: "₪" },
    accounts: [{ id: 1, name: "Savings", type: "bank", currency: "ILS", balance: 250, base_balance: 250 }],
    transfers: [] as { id: number; date: string; amount: number; currency: string; from_account: number; to_account: number }[],
    goals: [], reload: vi.fn(), notify: vi.fn(), confirm: vi.fn(), undo: vi.fn(),
  },
}));

vi.mock("../app/(finance)/store", () => ({ useFinance: () => mocks.context }));
vi.mock("@/lib/client", () => ({
  API: "/api", sendJSON: mocks.sendJSON, fmt: (amount: number) => String(amount),
  fmtCur: (amount: number, currency: string) => `${currency} ${amount}`,
  CURRENCIES: [{ code: "ILS", symbol: "₪" }, { code: "USD", symbol: "$" }, { code: "MGA", symbol: "Ar" }],
}));

const { default: AccountsPage } = await import("../app/(finance)/accounts/page");

it.each([true, false])("submits a destination-currency transfer with posted debit set: %s", async (useDebit) => {
  mocks.context.accounts = [
    { id: 1, name: "Checking", type: "bank", currency: "USD", balance: 100, base_balance: 100 },
    { id: 2, name: "Wallet", type: "cash", currency: "MGA", balance: 50, base_balance: 50 },
    { id: 3, name: "Other wallet", type: "cash", currency: "MGA", balance: 50, base_balance: 50 },
  ];
  render(<AccountsPage />);
  const panel = screen.getByRole("heading", { name: "Transfer between accounts" }).parentElement!;
  const [from, to, currency] = panel.querySelectorAll("select");
  const change = (element: Element, value: string) => fireEvent.change(element, { target: { value } });
  const label = /actual posted origin debit.*USD/i;
  change(panel.querySelector('input[placeholder="0.00"]')!, "100000");
  change(from, "3");
  change(to, "2");
  change(currency, "MGA");
  expect(screen.queryByLabelText(/actual posted origin debit/i)).toBeNull();
  change(from, "1");
  change(screen.getByLabelText(label), "23.57");
  if (!useDebit) {
    change(currency, "USD");
    expect(screen.queryByLabelText(/actual posted origin debit/i)).toBeNull();
    change(currency, "MGA");
    expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe("");
  }
  fireEvent.click(screen.getByRole("button", { name: "Transfer" }));

  await waitFor(() => expect(mocks.context.reload).toHaveBeenCalledOnce());
  expect(mocks.sendJSON).toHaveBeenCalledWith("/api/transfers", "POST", {
    amount: 100000, from_account: 1, to_account: 2, currency: "MGA", date: expect.any(String), note: "",
    ...(useDebit ? { posted_from_amount: 23.57 } : {}),
  });
});

afterEach(() => {
  cleanup();
  mocks.context.transfers = [];
  mocks.context.accounts = [{ id: 1, name: "Savings", type: "bank", currency: "ILS", balance: 250, base_balance: 250 }];
  vi.clearAllMocks();
});

it("reloads shared goals after creating a savings goal", async () => {
  render(<AccountsPage />);
  const goalsPanel = screen.getByRole("heading", { name: "Savings goals" }).parentElement!;
  fireEvent.change(goalsPanel.querySelector('input[placeholder="Emergency fund…"]')!, { target: { value: "Emergency fund" } });
  fireEvent.change(goalsPanel.querySelector('input[placeholder="0.00"]')!, { target: { value: "1000" } });
  fireEvent.change(goalsPanel.querySelector("select")!, { target: { value: "1" } });
  fireEvent.click(screen.getByRole("button", { name: "Add goal" }));

  await vi.waitFor(() => expect(mocks.context.reload).toHaveBeenCalledOnce());
});

it("notifies when saving a transfer fails and preserves the form for retry", async () => {
  mocks.context.accounts = [...mocks.context.accounts,
    { id: 2, name: "Cash", type: "cash", currency: "ILS", balance: 50, base_balance: 50 },
  ];
  mocks.sendJSON.mockRejectedValueOnce(new Error('{"error":"Historical FX lookup failed"}'));
  render(<AccountsPage />);
  const panel = screen.getByRole("heading", { name: "Transfer between accounts" }).parentElement!;
  const amount = panel.querySelector<HTMLInputElement>('input[type="number"]')!;
  const [from, to] = panel.querySelectorAll("select");
  fireEvent.change(amount, { target: { value: "100" } });
  fireEvent.change(from, { target: { value: "1" } });
  fireEvent.change(to, { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
  const saving = screen.getByRole<HTMLButtonElement>("button", { name: "Saving…" });
  expect(saving.disabled).toBe(true);
  fireEvent.click(saving);
  expect(mocks.sendJSON).toHaveBeenCalledOnce();

  await vi.waitFor(() => expect(mocks.context.notify).toHaveBeenCalledExactlyOnceWith(
    "Could not confirm the transfer. Refresh and check the transfer’s month before retrying.",
    6000,
  ));
  expect(mocks.context.reload).not.toHaveBeenCalled();
  expect([amount.value, from.value, to.value]).toEqual(["100", "1", "2"]);

  fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
  await vi.waitFor(() => expect(mocks.context.notify).toHaveBeenLastCalledWith("Transfer recorded"));
  expect(mocks.context.reload).toHaveBeenCalledOnce();
  expect(amount.value).toBe("");
});

it("shows an error without offering Undo when deletion cannot be confirmed", async () => {
  mocks.context.transfers = [{ id: 4, date: "2026-12-09", amount: 100, currency: "ILS", from_account: 1, to_account: 2 }];
  mocks.context.confirm.mockResolvedValueOnce(true);
  mocks.sendJSON.mockRejectedValueOnce(new Error("connection lost"));
  render(<AccountsPage />);
  fireEvent.click(screen.getByRole("button", { name: "Delete transfer of 2026-12-09" }));

  await vi.waitFor(() => expect(mocks.context.notify).toHaveBeenCalledExactlyOnceWith(
    "Could not confirm deletion. Refresh and check recent transfers.", 6000,
  ));
  expect(mocks.context.undo).not.toHaveBeenCalled();
});

it("drops optimistic account order when refreshed accounts have the same count", async () => {
  mocks.context.accounts = [
    { id: 1, name: "Checking", type: "bank", currency: "ILS", balance: 100, base_balance: 100 },
    { id: 2, name: "Cash", type: "cash", currency: "ILS", balance: 50, base_balance: 50 },
  ];
  const view = render(<AccountsPage />);
  const checking = screen.getByRole("button", { name: "Delete account Checking" }).closest(".account-card")!;
  const cash = screen.getByRole("button", { name: "Delete account Cash" }).closest(".account-card")!;
  fireEvent.dragStart(checking, { dataTransfer: { effectAllowed: "none" } });
  fireEvent.drop(cash);
  expect([...document.querySelectorAll(".account-card .label")].map((node) => node.textContent)).toEqual(["Cash (cash)", "Checking (bank)"]);

  mocks.context.accounts = [
    { id: 3, name: "Brokerage", type: "other", currency: "ILS", balance: 80, base_balance: 80 },
    { id: 4, name: "Wallet", type: "cash", currency: "ILS", balance: 20, base_balance: 20 },
  ];
  view.rerender(<AccountsPage />);

  expect([...document.querySelectorAll(".account-card .label")].map((node) => node.textContent)).toEqual(["Brokerage (other)", "Wallet (cash)"]);
  await vi.waitFor(() => expect(mocks.sendJSON).toHaveBeenCalledWith("/api/accounts/reorder", "POST", { ids: [2, 1] }));
});

it("uses fresh server order after an optimistic reorder", () => {
  mocks.context.accounts = [
    { id: 1, name: "Checking", type: "bank", currency: "ILS", balance: 100, base_balance: 100 },
    { id: 2, name: "Cash", type: "cash", currency: "ILS", balance: 50, base_balance: 50 },
  ];
  const view = render(<AccountsPage />);
  fireEvent.dragStart(screen.getByRole("button", { name: "Delete account Checking" }).closest(".account-card")!, { dataTransfer: { effectAllowed: "none" } });
  fireEvent.drop(screen.getByRole("button", { name: "Delete account Cash" }).closest(".account-card")!);

  mocks.context.accounts = [...mocks.context.accounts];
  view.rerender(<AccountsPage />);

  expect([...document.querySelectorAll(".account-card .label")].map((node) => node.textContent)).toEqual(["Checking (bank)", "Cash (cash)"]);
});
