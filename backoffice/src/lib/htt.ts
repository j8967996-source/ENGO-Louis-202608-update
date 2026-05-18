// HTT 出海訂單系統 API client
//
// 流程:
//   1. getValidToken(userId) → 拿該 user 的有效 JWT (從快取或重新登入)
//   2. 用 token + apikey 呼叫 HTT 的 PostgREST API (因為 HTT 也是 Supabase 後端)
//
// Token 1 小時有效, 我們在過期前 5 分鐘就主動 refresh, 避免用到一半過期.

import { createServiceClient } from "@/lib/supabase/server";
import { decrypt } from "@/lib/htt-crypto";

// HTT 的 production 環境固定常數 (來自 api_integration_guide.md §1)
// 這個 anon key 是 public 的, 跟一般 Supabase 前端一樣可以放 code 裡
export const HTT_BASE_URL = "https://wfhoomlomzamxwxhziyg.supabase.co";
export const HTT_API_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndmaG9vbWxvbXphbXh3eGh6aXlnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzEzMzUxMjMsImV4cCI6MjA4NjkxMTEyM30.08vxz42WpvmfZ-V1PIXssPo_6MdsCEt8NZmgVfCzIP8";
// 注意: api_integration_guide.md 文件給的 08cc9b61-a0b5-45cb-8df1-a61c81f133ad 是錯的
// 實際打 HTT companies 表查到的真正 ID 是這個 (H Hospitality Group)
export const HTT_COMPANY_ID = "4101d579-c16b-477a-a858-e20f788c617b";
// 注意: 文件給 e44eabb3-... (WEB) 是錯的, ENGO 在 HTT 有專屬 source
// 用錯 source 會導致 booking 跑到 WEB 池子, HTT UI 在 ENGO 那頁看不到
// 而且 ENGO source 用 TA pricelist (旅行社價, 比 STANDARD 便宜)
export const HTT_SOURCE_ID = "a8f60238-698c-4fcb-a7f6-341426a695e2"; // ENGO source
// ENGO source 對應的 pricelist (TA = Travel Agency 旅行社價)
export const HTT_PRICELIST_ID = "TA";

// El Nido Environmental Development Tax Fund — 固定 PHP 400/人.
// 出團「第一天」: 全部非 repeater (是第一次出海), 每人都要 400.
// 出團「第二天起」: 名字跟前一天 push 的某一筆 guest 重複 → is_repeater="Yes", ETDF=0.
// 非 repeater 即使是第二天也照收 (例: 第二天臨時加新客人).
export const HTT_ETDF_FEE_DEFAULT = 400;

// 過期前 5 分鐘就 refresh, 避免打到一半剛好過期
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;

export class HttApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly body?: unknown
  ) {
    super(message);
    this.name = "HttApiError";
  }
}

export class HttCredentialsMissingError extends Error {
  constructor() {
    super("該 user 還沒設定 HTT 帳號 (email/password)");
    this.name = "HttCredentialsMissingError";
  }
}

interface HttLoginResponse {
  access_token: string;
  expires_in: number; // 秒
}

// 直接用帳密呼叫 HTT auth, 不走快取. token 拿到不存 DB.
async function loginToHtt(email: string, password: string): Promise<HttLoginResponse> {
  const res = await fetch(`${HTT_BASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: {
      apikey: HTT_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new HttApiError(
      `HTT 登入失敗 (${res.status}): ${body.error_description || body.msg || "unknown"}`,
      res.status,
      body
    );
  }
  if (!body.access_token) {
    throw new HttApiError("HTT 回傳沒有 access_token", res.status, body);
  }
  return {
    access_token: body.access_token,
    expires_in: body.expires_in ?? 3600,
  };
}

// 取得指定 user 的有效 token: 優先用快取, 過期/沒快取就重登並寫回 DB
export async function getValidToken(backofficeUserId: string): Promise<string> {
  const svc = await createServiceClient();
  const { data: user, error } = await svc
    .from("backoffice_users")
    .select("htt_email, htt_password_encrypted, htt_cached_token, htt_token_expires_at")
    .eq("id", backofficeUserId)
    .single();

  if (error || !user) throw new Error(`找不到 user ${backofficeUserId}`);
  if (!user.htt_email || !user.htt_password_encrypted) {
    throw new HttCredentialsMissingError();
  }

  // 快取還夠用就直接回
  if (user.htt_cached_token && user.htt_token_expires_at) {
    const expiresAt = new Date(user.htt_token_expires_at).getTime();
    if (expiresAt - Date.now() > TOKEN_REFRESH_BUFFER_MS) {
      return user.htt_cached_token;
    }
  }

  // 重新登入
  const password = decrypt(user.htt_password_encrypted);
  const { access_token, expires_in } = await loginToHtt(user.htt_email, password);
  const expiresAt = new Date(Date.now() + expires_in * 1000).toISOString();

  // 寫回快取 (失敗不影響本次調用; 下次再試)
  await svc
    .from("backoffice_users")
    .update({ htt_cached_token: access_token, htt_token_expires_at: expiresAt })
    .eq("id", backofficeUserId);

  return access_token;
}

// 共用 fetch wrapper: 自動帶兩個 header, 處理錯誤
async function httFetch<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${HTT_BASE_URL}${path}`, {
    ...init,
    headers: {
      apikey: HTT_API_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new HttApiError(
      `HTT API ${res.status}: ${(body as { message?: string }).message || JSON.stringify(body)}`,
      res.status,
      body
    );
  }
  return body as T;
}

// =============================================================
// Master data
// =============================================================

export interface HttRoute {
  id: string;
  name: string;
  default_is_private: boolean;
  default_boat_type: string;
  default_lagoon_fee: number;
}

export async function getRoutes(token: string): Promise<HttRoute[]> {
  return httFetch<HttRoute[]>(
    "/rest/v1/routes?select=id,name,default_is_private,default_boat_type,default_lagoon_fee",
    token
  );
}

export async function getLockedDates(token: string): Promise<string[]> {
  // 只撈今天起的鎖定日期, 過去的對開新團沒用.
  // 用 UTC today 就好, 跟 Manila 最多差一天且只會多包一筆 (寧多勿少)
  const today = new Date().toISOString().slice(0, 10);
  const rows = await httFetch<{ locked_date: string }[]>(
    `/rest/v1/locked_dates?select=locked_date&locked_date=gte.${today}`,
    token
  );
  return rows.map((r) => r.locked_date);
}

// price_conditions 的欄位視 HTT 那邊 schema 而定, 先用 unknown 給 caller 自己處理
export async function getPriceConditions(token: string, date: string): Promise<unknown[]> {
  return httFetch<unknown[]>(
    `/rest/v1/price_conditions?select=*&valid_from=lte.${date}&valid_to=gte.${date}`,
    token
  );
}

// =============================================================
// 建立 booking + guests (Phase 3 會用)
// =============================================================

export interface HttBookingHeaderInput {
  tour_date: string;       // YYYY-MM-DD
  tour_time: string;       // HH:MM
  route_id: string;
  pax_count: number;
  boat_type: "Bangka" | "Speedboat";
  is_private: boolean;
  billing_to: string;        // ENGO source 對應的 default 是 "ENGO"
  payment_method: "Online" | "SOA";  // ENGO source 用 SOA (對帳單記帳, 不走金流)
  payment_reference: string; // 我們的 transaction id (可暫用 ENGO booking number)
  created_by: string;        // 該 user 的 HTT email
}

export interface HttBooking {
  id: string;
  [k: string]: unknown;
}

export async function createBookingHeader(
  token: string,
  input: HttBookingHeaderInput
): Promise<HttBooking> {
  // 一步到位送出: 直接 status="Open" (= remove hold 後狀態)
  // 因為 ENGO 端已經有 draft 編輯流程, 不需要再經過 HTT 端的 On Hold 階段
  const rows = await httFetch<HttBooking[]>("/rest/v1/bookings", token, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      company_id: HTT_COMPANY_ID,
      source_id: HTT_SOURCE_ID,
      status: "Open",
      ...input,
    }),
  });
  if (!rows[0]?.id) throw new HttApiError("HTT booking 沒回傳 id", undefined, rows);
  return rows[0];
}

export interface HttGuestInput {
  name: string;
  age?: number | null;
  // HTT 那邊存 'Male'/'Female' (跟他們 UI dropdown 對齊); ENGO 內部用 'M'/'F', 在 push API 轉換
  gender?: "Male" | "Female" | null;
  nationality?: string | null;
  // is_repeater = "Yes" 表示之前同 booking/group 已出過海, etdf_fee 應為 0; 第一次是 null
  is_repeater?: "Yes" | null;
  etdf_fee: number;
  lagoon_fee: number;
  tour_rate: number;
  commission?: number;
  sequence: number;
}

// 預設國籍 (ENGO 沒存 nationality, 99% 客人是台灣); 例外的導遊事後到 HTT 改.
// HTT 系統用兩字母 ISO code, 不是全名.
export const DEFAULT_NATIONALITY = "TW";

export async function createBookingGuests(
  token: string,
  bookingId: string,
  guests: HttGuestInput[]
): Promise<void> {
  // 注意: api_integration_guide.md 範例有 is_manual: true, 但 HTT guests 表沒這欄
  // (探測過, 拿掉避免 schema cache 錯誤)
  const payload = guests.map((g) => ({
    company_id: HTT_COMPANY_ID,
    booking_id: bookingId,
    status: "Active",
    commission: 0,
    ...g,
  }));
  await httFetch("/rest/v1/guests", token, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
