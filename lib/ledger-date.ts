// Match the ledger's Israel calendar in both the browser and the server.
const ledgerDate = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "Asia/Jerusalem" });

export function ledgerToday(now = new Date()): string {
  return ledgerDate.format(now);
}