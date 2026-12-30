import { vi } from "vitest";

// Existing ledger handler tests isolate business logic. auth.test.ts exercises the real boundary.
vi.mock("@/lib/api-auth", () => ({ authenticated: (handler: unknown) => handler }));
