// ============================================================
// Cloudbeds API wrapper
// ============================================================
//
// 認證: 直接用 PMS API Key (不是 OAuth)
//   env: CLOUDBEDS_API_KEY     — 已在既有的 booking 整合用
//        CLOUDBEDS_BASE_URL    — 預設 https://hotels.cloudbeds.com/api/v1.2
//
// Rate fetching:
//   getRate({ propertyId, roomTypeId, ratePlanName?, checkIn, checkOut })
//     → 抓 Cloudbeds 牌價, ratePlanName 不傳 = 走預設 plan,
//       傳 = 走指定通路 (e.g. "El Nido Go", 用 ratePlanNamePublic 比對, 不分大小寫).
//       為什麼用 name 不用 ratePlanID:
//         同一通路 (e.g. "El Nido Go") 在 Cloudbeds 後台可能拆成多個 ratePlanID
//         (Deluxe 一個 ID, Suite 另一個 ID, public name 都是 "El Nido Go"),
//         用 name filter 自動匹配, 不用每個房型各設.
//     使用 /getRatePlans?detailedRates=true (已實測通的端點).
//     含 DB cache (1 小時 TTL), key 包含 ratePlanName 避免不同通路互相覆蓋.
// ============================================================

import { createServiceClient } from "@/lib/supabase/server";

const RATE_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

interface Config {
  apiKey: string;
  baseUrl: string;
}

function getConfig(): Config | null {
  const apiKey = process.env.CLOUDBEDS_API_KEY;
  if (!apiKey) return null;
  const baseUrl = process.env.CLOUDBEDS_BASE_URL || "https://hotels.cloudbeds.com/api/v1.2";
  return { apiKey, baseUrl };
}

export function isConfigured(): boolean {
  return !!process.env.CLOUDBEDS_API_KEY;
}

// ------------------------------------------------------------
// Generic fetch helper
// ------------------------------------------------------------
async function cbFetch<T = unknown>(
  path: string,
  params: Record<string, string | number> = {},
): Promise<T> {
  const cfg = getConfig();
  if (!cfg) throw new Error("CLOUDBEDS_API_KEY 未設定");
  const url = new URL(`${cfg.baseUrl}${path}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, String(v));
  }
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${cfg.apiKey}`, Accept: "application/json" },
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Cloudbeds ${path} (${res.status}): ${JSON.stringify(data)}`);
  }
  return data as T;
}

// ------------------------------------------------------------
// 列出所有 properties (給 admin UI 設定用)
// ------------------------------------------------------------
export interface CloudbedsHotel {
  propertyID: string;
  propertyName: string;
}

export async function listHotels(): Promise<CloudbedsHotel[]> {
  const data = await cbFetch<{ success: boolean; data?: Array<{ propertyID: string | number; propertyName: string }> }>("/getHotels");
  if (!data.success || !Array.isArray(data.data)) return [];
  return data.data.map(h => ({
    propertyID: String(h.propertyID),
    propertyName: h.propertyName,
  }));
}

// ------------------------------------------------------------
// 列出某 property 的所有 room types (給 admin UI 設定用)
// ------------------------------------------------------------
export interface CloudbedsRoomType {
  roomTypeID: string;
  roomTypeName: string;
  maxGuests?: number;
}

export async function listRoomTypes(propertyID: string): Promise<CloudbedsRoomType[]> {
  const data = await cbFetch<{
    success: boolean;
    data?: Array<{ roomTypeID: string | number; roomTypeName: string; maxGuests?: number }>;
  }>("/getRoomTypes", { propertyID });
  if (!data.success || !Array.isArray(data.data)) return [];
  return data.data.map(r => ({
    roomTypeID: String(r.roomTypeID),
    roomTypeName: r.roomTypeName,
    maxGuests: r.maxGuests,
  }));
}

// ------------------------------------------------------------
// 列出某 property 的所有 rate plans 名稱 (給 admin UI 設定用)
// 用 /getRatePlans, 不帶 detailedRates, 配合一個 1-day 區間拿 ratePlanNamePublic.
// ------------------------------------------------------------
export interface CloudbedsRatePlan {
  ratePlanID: string;
  ratePlanNamePublic: string;
  ratePlanNamePrivate?: string;
}

export async function listRatePlans(args: {
  propertyID: string;
  startDate: string;        // 任一個合理的查詢日 (用 today 即可)
  endDate: string;
}): Promise<CloudbedsRatePlan[]> {
  const data = await cbFetch<{
    success: boolean;
    data?: Array<{
      ratePlanID?: string | number | null;
      ratePlanNamePublic?: string;
      ratePlanNamePrivate?: string;
    }>;
  }>("/getRatePlans", {
    propertyID: args.propertyID,
    startDate: args.startDate,
    endDate: args.endDate,
  });
  if (!data.success || !Array.isArray(data.data)) return [];
  // 去重 (同 ratePlanID 在多個 roomType 會出現多次), 保留有 name 的那筆
  const map = new Map<string, CloudbedsRatePlan>();
  for (const r of data.data) {
    if (r.ratePlanID == null || !r.ratePlanNamePublic) continue;
    const id = String(r.ratePlanID);
    if (!map.has(id)) {
      map.set(id, {
        ratePlanID: id,
        ratePlanNamePublic: r.ratePlanNamePublic,
        ratePlanNamePrivate: r.ratePlanNamePrivate,
      });
    }
  }
  return Array.from(map.values());
}

// ------------------------------------------------------------
// Rate fetching with cache
// ------------------------------------------------------------
export interface RateResult {
  ratePerNight: number; // 整間房 / 每晚 (多晚則為平均)
  ccy: string;
  source: "cache" | "api";
  cachedAt: string;
}

// /getRatePlans?detailedRates=true 的回傳 schema (從實測得來)
interface CloudbedsRatePlansResponse {
  success?: boolean;
  data?: Array<{
    rateID?: number;
    ratePlanID?: string | number | null;       // 不存在 = 預設 plan (e.g. "Room with Breakfast")
    ratePlanNamePublic?: string;
    ratePlanNamePrivate?: string;
    roomTypeID: string | number;
    roomTypeName?: string;
    roomRate: number;                          // 整間房 / 每晚
    totalRate?: number;                        // 整間房 / 整段
    roomRateDetailed?: Array<{ date: string; rate: number }>;
    roomsAvailable?: number;
  }>;
  [k: string]: unknown;
}

/**
 * 抓某 property + 某房型 + (可選 rate plan name) 在某段日期的「整間房 / 每晚」平均牌價.
 * 先查 DB cache (TTL 1 小時, key 含 ratePlanName), miss 才打 Cloudbeds.
 */
export async function getRate(args: {
  propertyId: string;
  roomTypeId: string;
  /** 不傳 = 走預設 plan; 傳 = 走指定 ratePlanNamePublic (e.g. "El Nido Go") */
  ratePlanName?: string;
  checkIn: string;                              // 'YYYY-MM-DD'
  checkOut: string;                             // 'YYYY-MM-DD'
}): Promise<RateResult> {
  const { propertyId, roomTypeId, ratePlanName, checkIn, checkOut } = args;
  const supabase = await createServiceClient();

  // 1. cache lookup (NULL ratePlanName 用 .is(null), 否則 .eq)
  let cacheQuery = supabase
    .from("cloudbeds_rate_cache")
    .select("rate_per_night, ccy, cached_at")
    .eq("cloudbeds_property_id", propertyId)
    .eq("cloudbeds_room_type_id", roomTypeId)
    .eq("check_in_date", checkIn)
    .eq("check_out_date", checkOut);
  cacheQuery = ratePlanName
    ? cacheQuery.eq("cloudbeds_rate_plan_name", ratePlanName)
    : cacheQuery.is("cloudbeds_rate_plan_name", null);
  const { data: cached, error: cacheErr } = await cacheQuery.maybeSingle();
  if (cacheErr) throw new Error(`rate cache read: ${cacheErr.message}`);

  if (cached) {
    const age = Date.now() - new Date(cached.cached_at).getTime();
    if (age < RATE_CACHE_TTL_MS) {
      return {
        ratePerNight: Number(cached.rate_per_night),
        ccy: cached.ccy,
        source: "cache",
        cachedAt: cached.cached_at,
      };
    }
  }

  // 2. Cloudbeds /getRatePlans?detailedRates=true (已實測過的正確端點)
  // 這個 call 會回該 property 整段日期的所有 rate plan × room type 矩陣,
  // 然後在 parseRate() 裡只挑我們要的 (roomTypeId + ratePlanName).
  const raw = await cbFetch<CloudbedsRatePlansResponse>("/getRatePlans", {
    propertyID: propertyId,
    startDate: checkIn,
    endDate: checkOut,
    detailedRates: "true",
  });
  const { rate, ccy } = parseRate(raw, roomTypeId, ratePlanName);

  // 3. write back cache
  const cachedAt = new Date().toISOString();
  await supabase.from("cloudbeds_rate_cache").upsert(
    {
      cloudbeds_property_id: propertyId,
      cloudbeds_room_type_id: roomTypeId,
      cloudbeds_rate_plan_name: ratePlanName ?? null,
      check_in_date: checkIn,
      check_out_date: checkOut,
      rate_per_night: rate,
      ccy,
      raw_response: raw,
      cached_at: cachedAt,
    },
    {
      onConflict:
        "cloudbeds_property_id,cloudbeds_room_type_id,cloudbeds_rate_plan_name,check_in_date,check_out_date",
    },
  );

  return { ratePerNight: rate, ccy, source: "api", cachedAt };
}

/**
 * 從 /getRatePlans 回傳挑出 (roomTypeId, ratePlanName) 那筆, 算平均每晚 rate.
 *
 * ratePlanName 用「前綴」比對 ratePlanNamePublic (不分大小寫), 不是完全相符. 原因:
 * 我們的合約價 plan 會隨季節換名 — 旺季叫「El Nido Go Contracted Rate」,
 * 淡季目前只有「El Nido Go Promo」. 存 "El Nido Go" 當前綴, 兩季都對得上.
 * 同時抓到多個時, 優先「Contracted Rate」(真正合約價), 沒有才退而用其餘 (Promo).
 *
 * Schema (實測得到):
 *   data: Array<{
 *     ratePlanID?: number              // 沒有 = 預設 plan
 *     ratePlanNamePublic?: string      // e.g. "El Nido Go Contracted Rate"
 *     roomTypeID: number,
 *     roomRate: number,                // 整間房 / 每晚
 *     roomRateDetailed: [{ date, rate }, ...]   // detailedRates=true 才有
 *   }>
 */
function parseRate(
  raw: CloudbedsRatePlansResponse,
  roomTypeId: string,
  ratePlanName?: string,
): { rate: number; ccy: string } {
  const arr = Array.isArray(raw.data) ? raw.data : [];
  const target = ratePlanName?.trim().toLowerCase();
  let matches = arr.filter((d) => {
    if (String(d.roomTypeID) !== String(roomTypeId)) return false;
    if (target) {
      // 前綴比對: "El Nido Go" 命中 "El Nido Go Promo" 和 "El Nido Go Contracted Rate"
      return String(d.ratePlanNamePublic ?? "").trim().toLowerCase().startsWith(target);
    }
    return d.ratePlanID == null; // 不指定 ratePlan = 預設 plan (沒 ratePlanID 那筆)
  });

  // 同時命中多個 plan 時, 優先真正合約價 (名稱含 "contracted"); 沒有才用其餘 (Promo).
  if (target) {
    const contracted = matches.filter((d) =>
      String(d.ratePlanNamePublic ?? "").toLowerCase().includes("contracted"),
    );
    if (contracted.length > 0) matches = contracted;
  }

  if (matches.length === 0) {
    throw new Error(
      `Cloudbeds 沒匹配 roomType=${roomTypeId} ratePlan=${ratePlanName ?? "(default)"}`,
    );
  }

  // 多晚: roomRateDetailed 是逐日 rate, 攤平算平均.
  // 沒 detailedRates 就退回用 roomRate (1 筆當平均).
  const dailies: number[] = [];
  for (const m of matches) {
    if (Array.isArray(m.roomRateDetailed) && m.roomRateDetailed.length > 0) {
      for (const d of m.roomRateDetailed) dailies.push(Number(d.rate));
    } else {
      dailies.push(Number(m.roomRate));
    }
  }
  const valid = dailies.filter((n) => Number.isFinite(n) && n > 0);
  if (valid.length === 0) {
    throw new Error(
      `Cloudbeds 回傳 rate 無效 roomType=${roomTypeId} ratePlan=${ratePlanName ?? "(default)"}`,
    );
  }
  const avg = valid.reduce((s, n) => s + n, 0) / valid.length;
  // currency 不從這個回傳取 (Cloudbeds 有時不帶), 由 hotel master 的 ccy 決定; 預設 PHP.
  return { rate: avg, ccy: "PHP" };
}

/** 強制清空 rate cache (debug 用) */
export async function clearRateCache() {
  const supabase = await createServiceClient();
  await supabase
    .from("cloudbeds_rate_cache")
    .delete()
    .neq("id", "00000000-0000-0000-0000-000000000000");
}
