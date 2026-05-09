// ============================================================
// Cloudbeds API wrapper
// ============================================================
//
// 認證：直接用 PMS API Key（不是 OAuth）
//   env: CLOUDBEDS_API_KEY     — 已在既有的 booking 整合用
//        CLOUDBEDS_BASE_URL    — 預設 https://hotels.cloudbeds.com/api/v1.2
//
// 主要功能：
//   getRate({ propertyId, roomTypeId, checkIn, checkOut })
//     → 抓 Cloudbeds 牌價（含 cache，避免重複打 API）
//
// 注意：實際 API 回傳格式可能要等真接通到「報價這個 use case」時 adjust parseRate()。
//      Cloudbeds /getRate 端點的 schema 我這邊是參考文件猜的。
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
// 列出所有 properties（給 admin UI 設定用）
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
// 列出某 property 的所有 room types（給 admin UI 設定用）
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
// Rate fetching with cache
// ------------------------------------------------------------
export interface RateResult {
  ratePerNight: number; // 整間房 / 每晚
  ccy: string;
  source: "cache" | "api";
  cachedAt: string;
}

interface CloudbedsRateResponse {
  success?: boolean;
  data?: Array<{
    date?: string;
    rate?: number | string;
    currency?: string;
  }>;
  [k: string]: unknown;
}

/**
 * 抓某房型某段日期的「整間房 / 每晚」牌價平均值。
 * 先查 DB cache（TTL 1 小時），miss 才打 Cloudbeds /getRate。
 *
 * 注意：parseRate() 是用 Cloudbeds 文件猜的格式。
 *      實際接通時若 schema 不同（例如 rate 在另個 field），改 parseRate 即可。
 */
export async function getRate(args: {
  propertyId: string;
  roomTypeId: string;
  checkIn: string; // 'YYYY-MM-DD'
  checkOut: string; // 'YYYY-MM-DD'
}): Promise<RateResult> {
  const { propertyId, roomTypeId, checkIn, checkOut } = args;
  const supabase = await createServiceClient();

  // 1. cache lookup
  const { data: cached, error: cacheErr } = await supabase
    .from("cloudbeds_rate_cache")
    .select("rate_per_night, ccy, cached_at")
    .eq("cloudbeds_property_id", propertyId)
    .eq("cloudbeds_room_type_id", roomTypeId)
    .eq("check_in_date", checkIn)
    .eq("check_out_date", checkOut)
    .maybeSingle();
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

  // 2. Cloudbeds API
  const raw = await cbFetch<CloudbedsRateResponse>("/getRate", {
    propertyID: propertyId,
    roomTypeID: roomTypeId,
    startDate: checkIn,
    endDate: checkOut,
  });
  const { rate, ccy } = parseRate(raw);

  // 3. write back cache
  const cachedAt = new Date().toISOString();
  await supabase.from("cloudbeds_rate_cache").upsert(
    {
      cloudbeds_property_id: propertyId,
      cloudbeds_room_type_id: roomTypeId,
      check_in_date: checkIn,
      check_out_date: checkOut,
      rate_per_night: rate,
      ccy,
      raw_response: raw,
      cached_at: cachedAt,
    },
    { onConflict: "cloudbeds_property_id,cloudbeds_room_type_id,check_in_date,check_out_date" },
  );

  return { ratePerNight: rate, ccy, source: "api", cachedAt };
}

/**
 * 從 Cloudbeds rate response 解析平均每晚牌價。
 * 接通後若 schema 不同，只要改這個函式（其他不用動）。
 */
function parseRate(raw: CloudbedsRateResponse): { rate: number; ccy: string } {
  const arr = Array.isArray(raw.data) ? raw.data : [];
  if (arr.length === 0) {
    throw new Error("Cloudbeds /getRate 沒有回 data（schema 待確認）");
  }
  const rates = arr.map(d => Number(d.rate)).filter(n => Number.isFinite(n) && n > 0);
  if (rates.length === 0) {
    throw new Error("Cloudbeds /getRate 解析失敗（parseRate 需依實際回傳格式調整）");
  }
  const avg = rates.reduce((s, n) => s + n, 0) / rates.length;
  const ccy = arr[0]?.currency || "PHP";
  return { rate: avg, ccy };
}

/** 強制清空 rate cache（debug 用） */
export async function clearRateCache() {
  const supabase = await createServiceClient();
  await supabase
    .from("cloudbeds_rate_cache")
    .delete()
    .neq("id", "00000000-0000-0000-0000-000000000000");
}
