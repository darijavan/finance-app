import { Suspense, type ReactNode } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { hasSession, sessionCookie } from "@/lib/auth";
import FinanceProvider from "./store";

export default async function FinanceLayout({ children }: { children: ReactNode }) {
  if (!hasSession((await cookies()).get(sessionCookie())?.value)) redirect("/login");

  return (
    <Suspense
      fallback={
        <div className="app">
          <div className="topbar"><h1>💰 Finance</h1></div>
        </div>
      }
    >
      <FinanceProvider>
        {children}
        <form method="post" action="/auth/logout" style={{ textAlign: "right" }}>
          <button className="btn secondary" type="submit">Sign out</button>
        </form>
      </FinanceProvider>
    </Suspense>
  );
}
