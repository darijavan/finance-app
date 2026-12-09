"use client";

import { useRef, useState } from "react";
import { useFinance } from "../store";
import { API, sendJSON, fmt, fmtCur, CURRENCIES } from "@/lib/client";
import type { Subscription } from "@/lib/types";
import { useSort, useSorted, SortHeader } from "@/lib/sort";
import { tagTextColor } from "@/lib/tag-color";

export default function SubscriptionsPage() {
  const {
    month, sym, settings, subscriptions, summary, expenseCats, incomeCats, accounts, reload, notify,
  } = useFinance();

  const [sName, setSName] = useState("");
  const [sAmount, setSAmount] = useState("");
  const [sDir, setSDir] = useState<"expense" | "income">("expense");
  const [sFreq, setSFreq] = useState<"monthly" | "yearly">("monthly");
  const [sCat, setSCat] = useState<string>("");
  const [sCur, setSCur] = useState<string>(settings.currency || "ILS");
  const [sDay, setSDay] = useState("1");
  const [sMonth, setSMonth] = useState("1");
  const [sDate, setSDate] = useState<string>(""); // start date YYYY-MM-DD
  const [sAccount, setSAccount] = useState<string>("");
  const [sEditId, setSEditId] = useState<number | null>(null);
  const [chargeCorrection, setChargeCorrection] = useState<Subscription | null>(null);
  const [postedChargeAmount, setPostedChargeAmount] = useState("");

  const sort = useSort<"name" | "amount" | "paymentDay" | "freq" | "monthly" | "cat">("paymentDay");
  const sortedSubs = useSorted(subscriptions, sort, {
    name: (s) => s.name,
    amount: (s) => s.amount,
    paymentDay: (s) => s.day_of_month,
    freq: (s) => s.frequency,
    monthly: (s) => s.monthly_equivalent || 0,
    cat: (s) => s.category_name || "",
  });

  const formRef = useRef<HTMLDivElement>(null);

  const startEditSub = (s: Subscription) => {
    // The form lives above the list — bring it into view so the edit is obvious.
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    formRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    setSEditId(s.id);
    setSName(s.name);
    setSAmount(String(s.amount));
    setSDir(s.direction);
    setSFreq(s.frequency);
    setSCat(s.category_id != null ? String(s.category_id) : "");
    setSCur(s.currency || settings.currency || "ILS");
    setSDay(String(s.day_of_month));
    setSMonth(s.month_of_year != null ? String(s.month_of_year) : "1");
    setSDate(s.start_date || "");
    setSAccount(s.account_id != null ? String(s.account_id) : "");
  };

  const cancelEditSub = () => {
    setSEditId(null);
    setSName(""); setSAmount(""); setSCat("");
    setSDir("expense"); setSFreq("monthly"); setSDay("1"); setSMonth("1"); setSDate(""); setSAccount("");
  };

  const saveSubscription = async () => {
    const amount = parseFloat(sAmount);
    if (!sName.trim() || !Number.isFinite(amount) || amount <= 0) 

    return notify("Enter name + amount");
    const payload: Record<string, unknown> = {
      name: sName.trim(), amount, direction: sDir, frequency: sFreq, currency: sCur,
      category_id: sCat ? Number(sCat) : null,
      day_of_month: Number(sDay), month_of_year: sFreq === "yearly" ? Number(sMonth) : null,
      start_date: sDate ? sDate : null,
      account_id: sAccount ? Number(sAccount) : null,
    };
    if (sEditId != null) payload.subscription_id = sEditId;
    if (sEditId != null) {
      await sendJSON(`${API}/subscriptions/${sEditId}`, "PUT", payload);
      notify("Updated");
    } else {
      await sendJSON(`${API}/subscriptions`, "POST", payload);
      notify("Subscription added");
    }
    cancelEditSub();
    reload();
  };

  const setSubscriptionActive = async (subscription: Subscription) => {
    await sendJSON(`${API}/subscriptions/${subscription.id}`, "PUT", { active: !subscription.active });
    notify(subscription.active ? "Subscription inactive — future charges paused" : "Subscription reactivated");
    reload();
  };

  const chargeSubscriptions = async () => {
    try {
      const r = await sendJSON<{ created: number }>(`${API}/subscriptions/charge?month=${month}`, "POST");
      notify(`Charged ${r.created} subscription(s)`);
    } catch {
      notify("Could not confirm subscription charges. Refresh and check before retrying.");

      return;
    }
    reload();
  };

  const startChargeCorrection = (subscription: Subscription) => {
    setChargeCorrection(subscription);
    setPostedChargeAmount("");
  };

  const saveChargeCorrection = async () => {
    const amount = Number(postedChargeAmount);
    if (chargeCorrection?.last_charge_id == null || !Number.isFinite(amount) || amount <= 0) {

      return notify("Enter the actual deducted amount");
    }
    await sendJSON(`${API}/subscriptions/charge/${chargeCorrection.last_charge_id}`, "PUT", { posted_account_amount: amount });
    notify("Posted debit corrected");
    setChargeCorrection(null);
    setPostedChargeAmount("");
    reload();
  };

  return (
    <>
    <div className={sEditId != null ? "panel editing" : "panel"} ref={formRef}>
      <h2>{sEditId != null ? "Edit subscription" : "Add subscription"}</h2>
      <div className="row">
        <div className="field">
          <label>Name</label>
          <input value={sName} onChange={(e) => setSName(e.target.value)} placeholder="Netflix, Rent, Allowance…" />
        </div>
        <div className="field">
          <label>Amount</label>
          <input type="number" step="0.01" value={sAmount} onChange={(e) => setSAmount(e.target.value)} />
        </div>
        <div className="field">
          <label>Currency</label>
          <select className="currency-select" value={sCur} onChange={(e) => setSCur(e.target.value)} style={{ width: 90 }}>
            {CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>{c.code} ({c.symbol})</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Type</label>
          <select value={sDir} onChange={(e) => setSDir(e.target.value as any)}>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
          </select>
        </div>
        <div className="field">
          <label>Frequency</label>
          <select value={sFreq} onChange={(e) => setSFreq(e.target.value as any)}>
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
          </select>
        </div>
        <div className="field">
          <label>Category</label>
          <select value={sCat} onChange={(e) => setSCat(e.target.value)}>
            <option value="">— none —</option>
            {(sDir === "expense" ? expenseCats : incomeCats).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Paid from</label>
          <select value={sAccount} onChange={(e) => setSAccount(e.target.value)}>
            <option value="">— none —</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Day of month</label>
          <input type="number" min="1" max="28" value={sDay} onChange={(e) => setSDay(e.target.value)} style={{ width: 70 }} />
        </div>
        <div className="field">
          <label>Start date</label>
          <input type="date" value={sDate} onChange={(e) => setSDate(e.target.value)} />
        </div>
        {sFreq === "yearly" && (
          <div className="field">
            <label>Month (1-12)</label>
            <input type="number" min="1" max="12" value={sMonth} onChange={(e) => setSMonth(e.target.value)} style={{ width: 70 }} />
          </div>
        )}
        {sEditId != null && <button className="btn secondary" onClick={cancelEditSub}>Cancel</button>}
        <button className="btn" onClick={saveSubscription}>{sEditId != null ? "Update" : "Add"}</button>
      </div>
    </div>

    <div className="panel">
      <h2>Subscriptions</h2>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn secondary small" onClick={chargeSubscriptions}>
          ⚡ Charge now ({month})
        </button>
        <span className="muted">
          Due subscriptions are charged <strong>automatically every night</strong> — this button only
          backfills the selected month if needed. Nothing is ever charged twice or ahead of its due day.
        </span>
      </div>
      {subscriptions.length === 0 && (
        <div className="empty">No subscriptions yet — add recurring bills or income above and they are charged automatically when due.</div>
      )}
      {subscriptions.length > 0 && (
        <table>
          <thead><tr>
            <SortHeader sort={sort} k="name">Name</SortHeader>
            <SortHeader sort={sort} k="amount">Amount</SortHeader>
            <SortHeader sort={sort} k="paymentDay">Payment day</SortHeader>
            <SortHeader sort={sort} k="freq">Freq</SortHeader>
            <SortHeader sort={sort} k="monthly">Monthly</SortHeader>
            <SortHeader sort={sort} k="cat">Cat</SortHeader>
            <th>Paid from</th>
            <th>Started</th>
            <th></th>
          </tr></thead>
          <tbody>
            {sortedSubs.map((s) => (
              <tr key={s.id} style={{ opacity: s.active ? 1 : 0.5 }}>
                <td>{s.name}</td>
                <td className={s.direction === "expense" ? "amount-expense" : "amount-income"}>
                  {s.direction === "expense" ? "-" : "+"}{fmtCur(s.amount, s.currency || settings.currency)}
                  {s.last_charge_amount != null && (s.last_charge_amount !== s.amount || s.last_charge_currency !== s.currency) && (
                    <span className="muted" title="Price or currency changed since the last charge" style={{ marginLeft: 6, fontSize: 12 }}>
                      ⚠ was {fmtCur(s.last_charge_amount, s.last_charge_currency || s.currency || settings.currency)}
                    </span>
                  )}
                </td>
                <td className="muted">{s.frequency === "yearly" ? `${s.month_of_year}/${s.day_of_month}` : s.day_of_month}</td>
                <td className="muted">{s.frequency}{s.frequency === "yearly" ? ` (m${s.month_of_year})` : ""}</td>
                <td className="muted">{s.monthly_equivalent == null ? "—" : fmtCur(s.monthly_equivalent, s.currency || settings.currency)}</td>
                <td><span className="tag" style={{ background: s.category_color || "#888", color: tagTextColor(s.category_color || "#888") }}>{s.category_name || "—"}</span></td>
                <td className="muted">{s.account_name || "—"}</td>
                <td className="muted">{s.start_date || "—"}</td>
                <td className="right actions">
                  <button className="btn secondary small" title="Edit" aria-label={`Edit subscription ${s.name}`}
                    onClick={() => startEditSub(s)}>✎</button>{" "}
                  <button className="btn secondary small" title={s.active ? "Pause future charges" : "Resume future charges"}
                    aria-label={`${s.active ? "Pause" : "Resume"} subscription ${s.name}`}
                    onClick={() => setSubscriptionActive(s)}>{s.active ? "Pause" : "Resume"}</button>{" "}
                  {s.last_charge_id != null && s.last_charge_account_currency != null && (
                    <button className="btn secondary small" title="Correct the actual bank debit" aria-label={`Correct posted debit for ${s.name}`}
                      onClick={() => startChargeCorrection(s)}>Adjust debit</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
        Total monthly subscriptions {fmt(summary?.recurring_monthly ?? 0, sym)} / month
        <span style={{ marginLeft: 6 }}>(converted to {settings.currency})</span>
        <span style={{ marginLeft: 16 }}>Remaining to pay: {fmt(summary?.remaining_subscriptions ?? 0, sym)}</span>
      </p>
    </div>
    {chargeCorrection && (
      <div className="panel editing">
        <h2>Correct posted debit — {chargeCorrection.name}</h2>
        <p className="muted">Charge dated {chargeCorrection.last_charge_date}. Leave the subscription price unchanged; enter only the amount actually deducted by the bank.</p>
        <div className="row">
          <div className="field">
            <label htmlFor="posted-subscription-debit">Actual deducted amount ({chargeCorrection.last_charge_account_currency})</label>
            <input id="posted-subscription-debit" type="number" min="0.01" step="0.01" value={postedChargeAmount}
              onChange={(e) => setPostedChargeAmount(e.target.value)} placeholder={chargeCorrection.last_charge_account_amount == null ? "" : String(chargeCorrection.last_charge_account_amount)} />
          </div>
          <button className="btn secondary" onClick={() => setChargeCorrection(null)}>Cancel</button>
          <button className="btn" onClick={saveChargeCorrection}>Save posted debit</button>
        </div>
      </div>
    )}
    </>
  );
}
