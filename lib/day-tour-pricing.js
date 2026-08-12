// ============================================
// Day Tour 一日遊報價計算
// 售價來源：service_item_prices（service_item = GF「Group Fee」）
//   以 tour_type(code=DAY-*) × 人數級距(tier_min~tier_max) 定位 unit_price
//   day tour 為全年單一價（effective_from=2025-01-01），不分季節
// 複用後台 quote 系統同一套規則（getSellPrice 的核心）
// ============================================

const { supabase } = require("./supabase");

// 目前開放 AI 報價的五類（自潛 freediving 系統尚未建立 tour_type/價格，之後補）
// aliases 僅供 system prompt 說明客人可能的講法，實際由 AI 從 code enum 挑選
const DAY_TOUR_ACTIVITIES = [
  { code: "DAY-S", label: "併船一日遊", aliases: ["併船", "拼船", "share boat"] },
  { code: "DAY-PVT", label: "包船一日遊", aliases: ["包船", "私人包船", "private boat"] },
  { code: "DAY-SPEED", label: "快艇一日遊", aliases: ["快艇", "speedboat"] },
  { code: "DAY-INLAND", label: "陸遊一日遊", aliases: ["陸遊", "陸地行程", "inland"] },
  { code: "DAY-SCUDA", label: "水肺潛水一日遊", aliases: ["水肺", "水肺潛水", "潛水", "scuba"] },
];

/**
 * 依「活動類別 code + 人數」算出 day tour 每人售價與總價
 * @param {string} activityCode 五類之一的 code（DAY-S / DAY-PVT / DAY-SPEED / DAY-INLAND / DAY-SCUDA）
 * @param {number} pax 人數
 * @returns {Promise<object>} 成功：{ ok:true, activity, pax, unitPrice, total, currency }
 *   失敗：{ ok:false, reason, ... }
 *     - unknown_activity：不是開放的五類
 *     - bad_pax：人數不合法
 *     - no_tier_for_pax：該類沒有這個人數的級距（附 minPax/maxPax 讓 AI 說明）
 *     - query_error：DB 查詢失敗
 */
async function resolveDayTourPrice(activityCode, pax) {
  const activity = DAY_TOUR_ACTIVITIES.find((a) => a.code === activityCode);
  if (!activity) return { ok: false, reason: "unknown_activity" };
  if (!Number.isInteger(pax) || pax < 1) return { ok: false, reason: "bad_pax", activity };

  // 只抓 GF（Group Fee）的價格列，避免把其他服務項目加進來
  const { data, error } = await supabase
    .from("service_item_prices")
    .select("unit_price, tier_min, tier_max, currency, tour_types!inner(code), service_items!inner(code)")
    .eq("tour_types.code", activityCode)
    .eq("service_items.code", "GF");

  if (error) return { ok: false, reason: "query_error", activity, error: error.message };
  const priceRows = data || [];

  // 找符合人數級距的價格列（tier_max 為 null 視為無上限）
  const matched = priceRows.filter(
    (r) => pax >= r.tier_min && (r.tier_max == null || pax <= r.tier_max)
  );

  if (matched.length === 0) {
    // 該類沒有這個人數的級距（例如併船最少 6 人、快艇最多 10 人）
    let minPax = null;
    let maxPax = null;
    for (const r of priceRows) {
      if (minPax == null || r.tier_min < minPax) minPax = r.tier_min;
      const rowMax = r.tier_max == null ? Infinity : r.tier_max;
      if (maxPax == null || rowMax > maxPax) maxPax = rowMax;
    }
    return {
      ok: false,
      reason: "no_tier_for_pax",
      activity,
      pax,
      minPax,
      maxPax: maxPax === Infinity ? null : maxPax,
    };
  }

  // day tour 通常單筆；若同級距有多列（基本價+加價）則加總，與後台規則一致
  const unitPrice = matched.reduce((sum, r) => sum + Number(r.unit_price), 0);
  const currency = matched[0].currency || "TWD";
  return { ok: true, activity, pax, unitPrice, total: unitPrice * pax, currency };
}

module.exports = { DAY_TOUR_ACTIVITIES, resolveDayTourPrice };
