// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  search: "month=2026-07",
  replace: vi.fn(),
  getJSON: vi.fn((url: string) => Promise.resolve(url.endsWith("/settings")
    ? { currency: "ILS", currency_symbol: "₪" }
    : [])),
}));

vi.mock("next/link", () => ({ default: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/transactions",
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/lib/client", () => ({
  API: "/api",
  CURRENCIES: [{ code: "ILS", symbol: "₪" }],
  currentMonth: () => "2026-10",
  getJSON: mocks.getJSON,
  monthList: () => ["2026-07", "2026-08", "2026-09"],
  sendJSON: vi.fn(),
}));

const { default: FinanceProvider, useFinance } = await import("../app/(finance)/store");

afterEach(() => {
  cleanup();
  mocks.search = "month=2026-07";
  vi.clearAllMocks();
  vi.useRealTimers();
});

it("gives a new transfer error its full time even if another toast was visible", async () => {
  vi.useFakeTimers();
  function Actions() {
    const { notify } = useFinance();

    return <><button onClick={() => notify("Enter a valid amount")}>Validate</button><button onClick={() => notify("Could not confirm the transfer", 6000)}>Fail</button></>;
  }
  await act(async () => { render(<FinanceProvider><Actions /></FinanceProvider>); });
  fireEvent.click(screen.getByRole("button", { name: "Validate" }));
  act(() => { vi.advanceTimersByTime(2150); });
  fireEvent.click(screen.getByRole("button", { name: "Fail" }));
  act(() => { vi.advanceTimersByTime(5999); });
  expect(screen.getByRole("status").textContent).toBe("Could not confirm the transfer");
  act(() => { vi.advanceTimersByTime(1); });
  expect(screen.queryByRole("status")).toBeNull();
});

it("shows a selected month immediately and later follows external URL navigation", async () => {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(<FinanceProvider><div>Content</div></FinanceProvider>);
  });
  const picker = screen.getByLabelText("Month") as HTMLSelectElement;

  fireEvent.change(picker, { target: { value: "2026-08" } });
  expect(picker.value).toBe("2026-08");
  expect(mocks.replace).toHaveBeenCalledWith("/transactions?month=2026-08");

  mocks.search = "month=2026-09";
  view.rerender(<FinanceProvider><div>Content</div></FinanceProvider>);
  expect(picker.value).toBe("2026-09");
});
