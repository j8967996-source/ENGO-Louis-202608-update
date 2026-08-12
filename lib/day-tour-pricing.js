// ============================================
// Day Tour 一日遊報價計算
// 售價來源：service_item_prices（service_item = GF「Group Fee」）
//   以 tour_type(code=DAY-*) × 出發日期(effective_from~effective_to) × 人數級距(tier_min~tier_max) 定位 unit_price
// 規則與後台 quote 系統（_shared.tsx getSellPrice）對齊，但改用「實際出發日」挑價：
//   後台是人在看、用月份挑季節；這裡是 AI 直接報給客人，必須用精確日期，
//   否則 2026-10-04~10-12 這種「連假加價」row 會被無條件加進去（見 supabase-migration-price-label-and-sum.sql）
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

// service_item_prices.tier_unit：'pax' = 每人價（×人數），'day'/'round' = 整團固定價（一日遊皆為 1 天 1 趟，不乘）
const PER_PAX_UNIT = "pax";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateStr(s) {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * 依「活動類別 code + 出發日期 + 人數」算出 day tour 售價
 * @param {string} activityCode 五類之一的 code（DAY-S / DAY-PVT / DAY-SPEED / DAY-INLAND / DAY-SCUDA）
 * @param {number} pax 人數
 * @param {string} tourDate 出發日期 YYYY-MM-DD（用來挑 effective_from~effective_to 的價格列）
 * @returns {Promise<object>} 成功：{ ok:true, activity, pax, tourDate, unitPrice, total, currency, perPax, rows }
 *   失敗：{ ok:false, reason, ... }
 *     - unknown_activity：不是開放的五類
 *     - bad_pax：人數不合法
 *     - bad_date：日期格式不是 YYYY-MM-DD 或不存在
 *     - no_price_for_date：該類有價格表，但沒有涵蓋這個出發日的列
 *     - no_tier_for_pax：該類該日期沒有這個人數的級距（附 minPax/maxPax 讓 AI 說明）
 *     - ambiguous_price：命中的列 tier_unit 或幣別不一致，無法安全加總（一律轉真人）
 *     - query_error：DB 查詢失敗
 */
async function resolveDayTourPrice(activityCode, pax, tourDate) {
  const activity = DAY_TOUR_ACTIVITIES.find((a) => a.code === activityCode);
  if (!activity) return { ok: false, reason: "unknown_activity" };
  if (!Number.isInteger(pax) || pax < 1) return { ok: false, reason: "bad_pax", activity };
  if (!isValidDateStr(tourDate)) return { ok: false, reason: "bad_date", activity };

  // 只抓 GF（Group Fee）的價格列，避免把其他服務項目加進來
  const { data, error } = await supabase
    .from("service_item_prices")
    .select(
      "unit_price, tier_min, tier_max, tier_unit, currency, effective_from, effective_to, label, tour_types!inner(code), service_items!inner(code)"
    )
    .eq("tour_types.code", activityCode)
    .eq("service_items.code", "GF");

  if (error) return { ok: false, reason: "query_error", activity, error: error.message };
  const priceRows = data || [];

  // 1) 先挑「生效期間涵蓋出發日」的列（YYYY-MM-DD 字串可直接比大小）
  //    這一步就是 base 20,000 與 連假加價 +5,000 的分野：只有日期落在加價區間才會被加總
  const activeRows = priceRows.filter(
    (r) =>
      (!r.effective_from || r.effective_from <= tourDate) &&
      (!r.effective_to || tourDate <= r.effective_to)
  );
  if (activeRows.length === 0) {
    return { ok: false, reason: "no_price_for_date", activity, pax, tourDate };
  }

  // 2) 再挑符合人數級距的列（tier_max 為 null 視為無上限）
  const matched = activeRows.filter(
    (r) => pax >= r.tier_min && (r.tier_max == null || pax <= r.tier_max)
  );

  if (matched.length === 0) {
    // 該類該日期沒有這個人數的級距（例如併船最少 6 人、快艇最多 10 人）
    let minPax = null;
    let maxPax = null;
    for (const r of activeRows) {
      if (minPax == null || r.tier_min < minPax) minPax = r.tier_min;
      const rowMax = r.tier_max == null ? Infinity : r.tier_max;
      if (maxPax == null || rowMax > maxPax) maxPax = rowMax;
    }
    return {
      ok: false,
      reason: "no_tier_for_pax",
      activity,
      pax,
      tourDate,
      minPax,
      maxPax: maxPax === Infinity ? null : maxPax,
    };
  }

  // 3) 命中多列＝基本價＋加價，依設計要加總；但單位或幣別不一致就不能加，寧可轉真人
  const units = new Set(matched.map((r) => r.tier_unit));
  const currencies = new Set(matched.map((r) => r.currency || "TWD"));
  if (units.size > 1 || currencies.size > 1) {
    console.error(
      `[DayTourPricing] ${activityCode} ${tourDate} ${pax}人 命中的價格列不一致`,
      { units: [...units], currencies: [...currencies] }
    );
    return { ok: false, reason: "ambiguous_price", activity, pax, tourDate };
  }

  const tierUnit = matched[0].tier_unit;
  const currency = matched[0].currency || "TWD";
  const sum = matched.reduce((acc, r) => acc + Number(r.unit_price), 0);
  const perPax = tierUnit === PER_PAX_UNIT;

  // 稽核用快照：留下實際命中的列，事後對帳才知道當時報的是哪幾筆
  const rows = matched.map((r) => ({
    unit_price: Number(r.unit_price),
    tier_min: r.tier_min,
    tier_max: r.tier_max,
    tier_unit: r.tier_unit,
    effective_from: r.effective_from,
    effective_to: r.effective_to,
    label: r.label,
  }));

  return {
    ok: true,
    activity,
    pax,
    tourDate,
    perPax,
    // perPax=false（tier_unit 為 day/round）是整團固定價，沒有「每人」的概念
    unitPrice: perPax ? sum : null,
    total: perPax ? sum * pax : sum,
    currency,
    rows,
  };
}

module.exports = { DAY_TOUR_ACTIVITIES, resolveDayTourPrice, isValidDateStr };