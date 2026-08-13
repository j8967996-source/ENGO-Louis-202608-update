// Acumatica ERP push helpers.
//
// 設計原則 (對齊 PR #6 的 acu-session pattern):
// - 不在這裡做 login/logout. 拿不到 user 的 acu-session cookie 就直接拒絕.
// - 過帳是用使用者本人的 ERP 身份 (不是服務帳號), 所以呼叫端必須先把 cookie 傳進來.
// - cookie 來源是 /api/auth/login 寫進去的 acu-session httpOnly cookie.
// - cookie 失效 -> 丟 ACU_SESSION_REQUIRED, route 轉成 401, 前端跳「ERP 連線過期, 請重新登入」.

const BASE = (process.env.ACU_BASE_URL ?? "").replace(/\/$/, "");
const API = `${BASE}/entity/Default/23.200.001`;

export class AcuSessionRequiredError extends Error {
  code = "ACU_SESSION_REQUIRED" as const;
  constructor() { super("Acumatica session required"); }
}

function ensureCookie(cookie: string | null | undefined): string {
  if (!cookie) throw new AcuSessionRequiredError();
  if (!BASE) throw new Error("ACU_BASE_URL not configured");
  return cookie;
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
}, userCookie: string | null | undefined) {
  const cookie = ensureCookie(userCookie);
  const body = {
    Module:      { value: "GL" },
    LedgerID:    { value: "MGMT" },
    BranchID:    { value: "ENGO" },
    CurrencyID:  { value: "TWD" },
    // 一定要用 TransactionDate — JournalTransaction 這個 entity 沒有 Date 欄位.
    // 送 Date 的話 Acumatica 會「靜默忽略」(不報錯), TransactionDate 取預設值 = 今天,
    // PostPeriod 也跟著跑到當月. 之前一直是送 Date, 所以傳票日期從來沒有生效過 —
    // 因為收款過帳的日期通常就是當天, 看不出差別, 直到收入認列改用 End Date 才露餡.
    // 註: AP 的 Bill entity 用的確實是 Date, 那邊不要跟著改.
    TransactionDate: { value: entry.date },
    Description: { value: entry.description },
    Hold:        { value: true },          // Step 1 一律 hold:true 才能塞 details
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

  const res = await fetch(`${API}/JournalTransaction?$expand=Details`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw new AcuSessionRequiredError();
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GL push failed (${res.status}): ${text.slice(0, 2000)}`);
  }
  const created = await res.json();

  // Step 2: release hold (除非呼叫端要求保留 hold)
  //
  // release 失敗「不」 throw: 傳票這時已經在 ERP 裡建好了, 硬 throw 會讓呼叫端以為整筆沒進去,
  // 使用者一重試就變成兩張重複傳票. 改成把結果掛在回傳值上, 由 UI 提示「已建立但仍在 Hold」.
  //
  // 傳票本身是平衡的 (借貸由呼叫端成對產生), 所以 release 失敗通常不是金額問題, 而是:
  //   - 會計期間已關帳 / 鎖定 (補過去月份最常踩到)
  //   - 科目或子科目 inactive
  //   - branch / ledger 權限不足
  let released = false;
  let releaseError: string | null = null;
  if (!entry.hold) {
    const batchNbr = created?.BatchNbr?.value;
    if (!batchNbr) {
      releaseError = "ERP did not return a BatchNbr, cannot release hold";
    } else {
      const r2 = await fetch(`${API}/JournalTransaction`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          Module:    { value: "GL" },
          BatchNbr:  { value: batchNbr },
          Hold:      { value: false },
        }),
      });
      if (r2.status === 401) throw new AcuSessionRequiredError();
      if (r2.ok) {
        released = true;
      } else {
        const text = await r2.text();
        releaseError = `Release hold failed (${r2.status}): ${text.slice(0, 500)}`;
      }
    }
  }

  return { entry: created, released, releaseError };
}

// Fetches latest TWD/PHP-style rate from frankfurter.app (ECB).
// 不需要 ERP session, 純對外 HTTP.
export async function getCurrencyRate(opts: {
  date: string;
  from: string;
  to: string;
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

// Acumatica CM301000 (Currency Rates inquiry) 透過自訂 endpoint API/23.200.001 取匯率.
// 必須 PUT, 必須帶 $expand=RateDetails.
//
// 用 RateReciprocal: e.g. 對 booking 來說 PHP cost / rate = TWD cost,
// 即 rate = 1 TWD 換多少 PHP (= TWD entry 的 RateReciprocal value),
// 所以呼叫時 toCurrency="PHP", fromCurrency="TWD".
export async function getAcumaticaCurrencyRate(opts: {
  toCurrency: string;     // body ToCurrency, e.g. "PHP"
  fromCurrency: string;   // 從 RateDetails 過濾, e.g. "TWD"
  date: string;           // EffectiveDate YYYY-MM-DD
}, userCookie: string | null | undefined): Promise<{ rate: number; effectiveDate: string } | null> {
  const cookie = ensureCookie(userCookie);
  const url = `${BASE}/entity/API/23.200.001/CurrencyRate?$expand=RateDetails`;
  const res = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      ToCurrency:    { value: opts.toCurrency },
      EffectiveDate: { value: opts.date },
    }),
  });
  if (res.status === 401) throw new AcuSessionRequiredError();
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Currency rate fetch failed (${res.status}): ${text.slice(0, 400)}`);
  }
  const data = await res.json();
  const detail = (data?.RateDetails ?? []).find(
    (d: { FromCurrency?: { value?: string } }) => d?.FromCurrency?.value === opts.fromCurrency
  );
  const rate = detail?.RateReciprocal?.value;
  if (typeof rate !== "number") return null;
  return { rate, effectiveDate: data?.EffectiveDate?.value ?? opts.date };
}

export async function attachFileToBill(opts: {
  guid?: string | null;
  refNbr?: string | null;
  filename: string;
  fileBuffer: ArrayBuffer;
  mimeType: string;
}, userCookie: string | null | undefined) {
  const cookie = ensureCookie(userCookie);
  const safeName = encodeURIComponent(opts.filename);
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
  if (res.status === 401) throw new AcuSessionRequiredError();
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Attach file failed (${res.status}): ${text.slice(0, 400)}`);
  }
  return true;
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
  currency?: string;
  lines: APLine[];
}, userCookie: string | null | undefined) {
  const cookie = ensureCookie(userCookie);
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
        AttributeBILLTYPE: { type: "CustomStringField", value: bill.request_category ?? "OP - El Nido Go" },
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

  const res = await fetch(`${API}/Bill?$expand=Details`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw new AcuSessionRequiredError();
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`AP push failed (${res.status}): ${text.slice(0, 400)}`);
  }
  const created = await res.json();

  const refNbr = created?.ReferenceNbr?.value;
  if (refNbr) {
    const r2 = await fetch(`${API}/Bill`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        Type:         { value: "Bill" },
        ReferenceNbr: { value: refNbr },
        Vendor:       { value: bill.vendor },
        Hold:         { value: false },
      }),
    });
    if (r2.status === 401) throw new AcuSessionRequiredError();
  }
  return created;
}
