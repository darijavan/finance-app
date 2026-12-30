import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { hasSession, sessionCookie } from "@/lib/auth";

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (hasSession((await cookies()).get(sessionCookie())?.value)) redirect("/");
  const failed = (await searchParams).error === "1";

  return (
    <main className="app" style={{ maxWidth: 420, marginBlock: 48 }}>
      <div className="topbar"><h1>💰 Finance</h1></div>
      <form className="panel" action="/auth/login" method="post" style={{ display: "grid", gap: 12 }}>
        <h2>Sign in</h2>
        <div className="field">
          <label htmlFor="passphrase">Passphrase</label>
          <input id="passphrase" name="passphrase" type="password" autoComplete="current-password"
            required maxLength={64} aria-invalid={failed} aria-describedby={failed ? "login-error" : undefined} />
        </div>
        {failed && <div id="login-error" role="alert">Could not sign in. Check your passphrase.</div>}
        <button className="btn" type="submit">Sign in</button>
      </form>
    </main>
  );
}
