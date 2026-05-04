const BASE = (process.env.ACU_BASE_URL ?? "").replace(/\/$/, "");
const API = `${BASE}/entity/Default/23.200.001`;

async function login(): Promise<string> {
  const res = await fetch(`${BASE}/entity/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: process.env.ACU_USERNAME,
      password: process.env.ACU_PASSWORD,
      company: process.env.ACU_COMPANY ?? "HHG",
    }),
  });
  if (!res.ok) throw new Error(`Acumatica login failed: ${res.status}`);
  const setCookie = res.headers.get("set-cookie") ?? "";
  // Extract all cookie name=value pairs (Acumatica needs .ASPXAUTH + ASP.NET_SessionId)
  const cookies = setCookie
    .split(/,(?=[^;]+=[^;])/)
    .map((c) => c.trim().split(";")[0].trim())
    .filter(Boolean);
  if (cookies.length === 0) throw new Error("No session cookie from Acumatica");
  return cookies.join("; ");
}

async function logout(cookie: string) {
  await fetch(`${BASE}/entity/auth/logout`, {
    method: "POST",
    headers: { Cookie: cookie },
  }).catch(() => {});
}

export interface GLLine {
  account: string;
  sub_account: string;
  debit_amount: number | null;
  credit_amount: number | null;
  transaction_desc: string;
}

export async function pushGLEntry(entry: {
  date: string;
  description: string;
  lines: GLLine[];
  hold?: boolean;
}) {
  if (!process.env.ACU_USERNAME) throw new Error("Acumatica credentials not configured (ACU_USERNAME missing)");
  const cookie = await login();
  try {
    const body = {
      Module:      { value: "GL" },
      LedgerID:    { value: "MGMT" },
      BranchID:    { value: "ENGO" },
      CurrencyID:  { value: "TWD" },
      Date:        { value: entry.date },
      Description: { value: entry.description },
      Hold:        { value: entry.hold ?? false },
      Details: entry.lines.map((l) => ({
        BranchID:    { value: "ENGO" },
        Account:     { value: l.account },
        Subaccount:  { value: l.sub_account.replace(/-/g, "") },
        Project:     { value: "X" },
        DebitAmount: { value: l.debit_amount ?? 0 },
        CreditAmount:{ value: l.credit_amount ?? 0 },
        TransactionDescription: { value: l.transaction_desc },
      })),
    };
    // Step 1: create with Hold:true so Acumatica accepts the detail lines
    body.Hold = { value: true };
    const res = await fetch(`${API}/JournalTransaction?$expand=Details`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`GL push failed (${res.status}): ${text.slice(0, 2000)}`);
    }
    const created = await res.json();

    // Step 2: release (Hold:false) only if not explicitly kept on hold
    if (!entry.hold) {
      const batchNbr = created?.BatchNbr?.value;
      if (batchNbr) {
        await fetch(`${API}/JournalTransaction`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify({
            Module:    { value: "GL" },
            BatchNbr:  { value: batchNbr },
            Hold:      { value: false },
          }),
        });
      }
    }
    return created;
  } finally {
    await logout(cookie);
  }
}



// Fetches latest TWD/PHP-style rate from frankfurter.app (ECB).
// Acumatica's default REST endpoint doesn't expose CurrencyRate, and this rate
// is only used for in-app cost allocation display — NOT for ERP postings.
export async function getCurrencyRate(opts: {
  date: string;   // YYYY-MM-DD (use "latest" if today)
  from: string;   // e.g. "TWD"
  to: string;     // e.g. "PHP"
}): Promise<number | null> {
  const today = new Date().toISOString().slice(0, 10);
  const datePart = opts.date && opts.date < today ? opts.date : "latest";
  const url = `https://api.frankfurter.app/${datePart}?from=${encodeURIComponent(opts.from)}&to=${encodeURIComponent(opts.to)}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const data = await res.json();
  const rate = data?.rates?.[opts.to];
  return typeof rate === "number" ? rate : null;
}

export async function attachFileToBill(opts: { guid?: string | null; refNbr?: string | null; filename: string; fileBuffer: ArrayBuffer; mimeType: string }) {
  if (!process.env.ACU_USERNAME) throw new Error("Acumatica credentials not configured");
  const cookie = await login();
  const safeName = encodeURIComponent(opts.filename);
  try {
    // Build URL: prefer composite key path (Bill/{Type}/{ReferenceNbr}); fall back to GUID
    let url: string;
    if (opts.refNbr) {
      url = `${API}/Bill/Bill/${encodeURIComponent(opts.refNbr)}/files/${safeName}`;
    } else if (opts.guid) {
      url = `${API}/Bill/${opts.guid}/files/${safeName}`;
    } else {
      throw new Error("Need guid or refNbr for attachment");
    }

    const res = await fetch(url, {
      method: "PUT",
      headers: {
        Cookie: cookie,
        "Content-Type": opts.mimeType || "application/octet-stream",
        "Accept": "application/json",
      },
      body: opts.fileBuffer,
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Attach file failed (${res.status}): ${text.slice(0, 400)}`);
    }
    return true;
  } finally {
    await logout(cookie);
  }
}

export interface APLine {
  account: string;
  sub_account: string;
  quantity: number;
  unit_cost: number;
  amount: number;
  transaction_desc: string;
}

export async function pushAPBill(bill: {
  vendor: string;
  vendor_ref: string;
  date: string;
  description: string;
  financial_branch: string;
  cash_account: string;
  request_category?: string;
  payment_or_liquidation?: string;
  currency?: string;     // default TWD
  lines: APLine[];
}) {
  if (!process.env.ACU_USERNAME) throw new Error("Acumatica credentials not configured (ACU_USERNAME missing)");
  const cookie = await login();
  try {
    const body: Record<string, unknown> = {
      Type:        { value: "Bill" },
      CurrencyID:  { value: bill.currency ?? "TWD" },
      CashAccount: { value: bill.cash_account },
      Vendor:      { value: bill.vendor },
      VendorRef:   { value: bill.vendor_ref },
      Date:        { value: bill.date },
      Description: { value: bill.description },
      BranchID:    { value: bill.financial_branch },
      Hold:        { value: true },
      custom: {
        Document: {
          AttributeBILLTYPE: { type: "CustomStringField", value: bill.request_category ?? "El Nido Go & VIP" },
          AttributePPMTYPE:  { type: "CustomStringField", value: bill.payment_or_liquidation ?? "Payment Request" },
        },
      },
      Details: bill.lines.map((l) => ({
        BranchID:               { value: bill.financial_branch },
        Account:                { value: l.account },
        Subaccount:             { value: l.sub_account.replace(/-/g, "") },
        Qty:                    { value: l.quantity },
        UnitCost:               { value: l.unit_cost },
        Amount:                 { value: l.amount },
        TransactionDescription: { value: l.transaction_desc },
      })),
    };
    // Step 1: create with Hold:true to ensure CurrencyID and Details are accepted
    const res = await fetch(`${API}/Bill?$expand=Details`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`AP push failed (${res.status}): ${text.slice(0, 400)}`);
    }
    const created = await res.json();

    // Step 2: release (Hold:false)
    const refNbr = created?.ReferenceNbr?.value;
    if (refNbr) {
      await fetch(`${API}/Bill`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          Type:        { value: "Bill" },
          ReferenceNbr:{ value: refNbr },
          Vendor:      { value: bill.vendor },
          Hold:        { value: false },
        }),
      });
    }
    return created;
  } finally {
    await logout(cookie);
  }
}
