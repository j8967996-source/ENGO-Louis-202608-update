// ============================================================
// El Nido 2027 報價試算 — 資料與計算邏輯
// 來源：/Users/yu/Price/quote.html （獨立工具）
// 注意：此檔為「複本」，與 quote.html 的常數需手動同步。
//      DEPRECATED 區段已搬到 DB (service_items / service_item_prices / tour_types / tour_type_templates).
// ============================================================

export type Season = "peak" | "low";
export type TgType = "PV" | "Group" | "Group6" | "None";

// 旺季：Dec-Jun, 淡季：Jul-Nov
export function isPeak(month: number): boolean {
  return month === 12 || (month >= 1 && month <= 6);
}

// 依 effective_from 的「月份」分類季節 (不看年份, 永久有效):
//   12 月起 = 旺季 / 7 月起 = 淡季 / 其他(1月起等) = 全年通用價
export function seasonOfEffectiveFrom(effectiveFrom: string): "peak" | "low" | "all" {
  const m = Number(effectiveFrom.slice(5, 7));
  if (m === 12) return "peak";
  if (m === 7) return "low";
  return "all";
}

// 從同 tier 的價格 row 中, 依「月份→季節」挑出該用的 (全年價當 fallback).
// 回傳挑中的 row (可能多筆 = 基本價+加價, 由呼叫端加總).
export function pickSeasonRows<T extends { effective_from: string }>(paxRows: T[], month: number): T[] {
  if (paxRows.length === 0) return [];
  const desired = isPeak(month) ? "peak" : "low";
  let rows = paxRows.filter((p) => seasonOfEffectiveFrom(p.effective_from) === desired);
  if (rows.length === 0) rows = paxRows.filter((p) => seasonOfEffectiveFrom(p.effective_from) === "all");
  if (rows.length === 0) rows = paxRows;
  return rows;
}

// ------------------------------------------------------------
// 導遊費率
// ------------------------------------------------------------
const TG_PV: Record<2 | 3 | 4 | 5 | 6 | 7, number> = {
  2: 2500, 3: 1700, 4: 1250, 5: 1000, 6: 900, 7: 700,
};
const TG_GROUP = 300;
const TG_GROUP_6 = 500;

export function getTG(type: TgType, pax: number): number {
  if (type === "PV") {
    const p = Math.min(7, Math.max(2, pax)) as 2 | 3 | 4 | 5 | 6 | 7;
    return TG_PV[p];
  }
  if (type === "Group") return TG_GROUP;
  if (type === "Group6") return TG_GROUP_6;
  return 0;
}

// ------------------------------------------------------------
// 預設參數（與 quote.html 同步）
// ------------------------------------------------------------
export const DEFAULTS = {
  rate: 0.546,                  // TWD per PHP
  monthlyOpexTWD: 320000,       // 月固定成本（薪資+宿舍+廣告+雜支）
  monthlyPax: 50,               // 月平均成團人次
};

// 客製團毛利目標（旺季 / 淡季）
export const SEASON_MARGIN = {
  peak: 0.45,
  low: 0.40,
};

// 導遊費：一天 3000 TWD（整團共用，含小幫手攤平），按晚數 ÷ 人數攤到每人。
// 注意：320K 月固定成本(opex)不含正導薪水，故導遊費在此另計，不會重複計算。
export const GUIDE_DAY_RATE_TWD = 3000;

// ------------------------------------------------------------
// 成本項目 type (給客製模式 catalog 用; 從 service_items / hotel_room_types 動態組)
// ------------------------------------------------------------
export interface CostItem {
  cat: string;
  id: string;
  name: string;
  price: number;
  ccy: "TWD" | "PHP";
  type: "qty" | "check";
  note?: string;
  contractDiscount?: number;
  // 動態住宿項目專用 metadata (來自 hotel_room_types + Cloudbeds API).
  // 有這個欄位 = 此項目是從飯店主檔來的 (price 已是 per-pax-per-night, 已套合約折扣).
  // 沒這個欄位 = 一般 service_items 項目 (走原本 contractDiscount 邏輯).
  _accommodation?: {
    source: "cloudbeds_api" | "cloudbeds_cache" | "fallback";
    rawRatePerPax: number;       // 原始 per-pax 牌價 (整房價 / pax_per_room), 未套折扣
    contractDiscount: number;     // 0..1
    propertyName: string;
    warning?: string;
  };
}

// ------------------------------------------------------------
// 計算
// ------------------------------------------------------------
// 取得實付單價:
//   - 動態住宿項目 (有 _accommodation): item.price 已是 per-pax-per-night, 不再套折扣
//   - 一般 service_items: 有 contractDiscount 就套, 沒有就直接用 price
export function getEffectivePrice(item: CostItem): number {
  if (item._accommodation) return item.price;
  return item.contractDiscount ? item.price * item.contractDiscount : item.price;
}

export interface CostResult {
  totalTWD: number;
  totalPHP: number;
  byCat: Record<string, number>;  // 每類別 PHP 等值
  tgPhp: number;
}

export function calcCost(
  qtyMap: Record<string, number>,
  pax: number,
  tgType: TgType,
  days: number,
  rate: number,
  catalog: CostItem[] = [],
): CostResult {
  let totalPHP = 0;
  let totalTWD = 0;
  const byCat: Record<string, number> = {};

  for (const [id, q] of Object.entries(qtyMap)) {
    if (!q) continue;
    const item = catalog.find(it => it.id === id);
    if (!item) continue;
    const p = getEffectivePrice(item);
    const lt = q * p;
    if (item.ccy === "PHP") totalPHP += lt;
    else                    totalTWD += lt;
    const phpEq = item.ccy === "PHP" ? lt : lt / rate;
    byCat[item.cat] = (byCat[item.cat] || 0) + phpEq;
  }

  let tgPhp = 0;
  if (tgType !== "None" && days > 0) {
    tgPhp = getTG(tgType, pax) * days;
    totalPHP += tgPhp;
  }

  return {
    totalTWD: totalTWD + totalPHP * rate,
    totalPHP: totalPHP + totalTWD / rate,
    byCat,
    tgPhp,
  };
}

// 每人攤分固定成本（TWD）
export function opexPerPaxTWD(monthlyOpexTWD: number, monthlyPax: number): number {
  if (!monthlyPax || monthlyPax <= 0) return 0;
  return monthlyOpexTWD / monthlyPax;
}

// ------------------------------------------------------------
// 合作扣減（同業/合作旅行社報價試算）
// ------------------------------------------------------------
// 給定原售價 + 真實保本價（含 opex 攤分）+ 每人扣減金額，
// 回傳合作價、合作淨利率（健康評估用）。
export interface PartnerScenario {
  pax: number;
  suggested: number;       // 原售價（每人）
  partnerSell: number;     // 合作價 = suggested - discount
  netProfit: number;       // 合作淨利（每人，含 opex）
  netMargin: number;       // 0~1
  available: boolean;
}

export function calcPartnerNet(suggested: number, minPrice: number, discount: number) {
  // suggested - discount = partnerSell；minPrice 已含 opex 攤分（= 真實保本價）
  const partnerSell = suggested - discount;
  const netProfit = partnerSell - minPrice;
  const netMargin = partnerSell > 0 ? netProfit / partnerSell : 0;
  return { partnerSell, netProfit, netMargin };
}

// 對客製團跑 2-7 人各別的合作試算（每個 pax 重新算成本/建議價）
export function calcPartnerScenariosForCustom(
  args: {
    items: Record<string, number>;
    tgType: TgType;
    tgDays: number;
    month: number;
    discount: number;
    catalog?: CostItem[];
    targetMarginOverride?: number | null;
  },
): PartnerScenario[] {
  const { items, tgType, tgDays, month, discount, catalog, targetMarginOverride } = args;
  const result: PartnerScenario[] = [];

  for (let p = 2; p <= 7; p++) {
    const q = getCustomQuote({ items, pax: p, tgType, tgDays, month, catalog, targetMarginOverride });
    const { partnerSell, netProfit, netMargin } = calcPartnerNet(q.suggested, q.minPrice, discount);
    result.push({
      pax: p,
      suggested: q.suggested,
      partnerSell,
      netProfit,
      netMargin,
      available: true,
    });
  }
  return result;
}

// 客製團報價：傳入項目清單 / 人數 / 導遊 / 月份，回算售價建議.
// targetMarginOverride: 載入套餐時, 用「套餐 DB 牌價對套餐成本的毛利 + 1%」當目標, 取代季節預設.
export function getCustomQuote(args: {
  items: Record<string, number>;
  pax: number;
  tgType: TgType;
  tgDays: number;
  month: number;
  catalog?: CostItem[];
  targetMarginOverride?: number | null;
}) {
  const { items, pax, tgType, tgDays, month, catalog, targetMarginOverride } = args;
  const peak = isPeak(month);
  const seasonKey: Season = peak ? "peak" : "low";
  const targetMargin = targetMarginOverride != null ? targetMarginOverride : SEASON_MARGIN[seasonKey];

  const cost = calcCost(items, pax, tgType, tgDays, DEFAULTS.rate, catalog);
  const opexPP = opexPerPaxTWD(DEFAULTS.monthlyOpexTWD, DEFAULTS.monthlyPax);
  const minPrice = Math.round(cost.totalTWD + opexPP);

  // 建議售價：要達到 targetMargin 毛利率 → sell = cost / (1 - margin)
  // 只用「純成本」當基底, 不含 opex 攤分 (避免每人攤分成本拉高目標售價).
  // opex 仍進 minPrice (真實保本價), 報低於 minPrice 才會虧.
  const baseForMargin = cost.totalTWD;
  const suggested = Math.round(baseForMargin / (1 - targetMargin));

  const grossMargin = suggested > 0 ? (suggested - cost.totalTWD) / suggested : 0;
  const netMargin = suggested > 0 ? (suggested - cost.totalTWD - opexPP) / suggested : 0;

  return {
    peak,
    season: seasonKey,
    targetMargin,
    suggested,
    minPrice,
    // admin only
    cost,
    opexPP,
    grossMargin,
    netMargin,
  };
}
