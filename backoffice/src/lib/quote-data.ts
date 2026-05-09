// ============================================================
// El Nido 2027 報價試算 — 資料與計算邏輯
// 來源：/Users/yu/Price/quote.html （獨立工具）
// 注意：此檔為「複本」，與 quote.html 的常數需手動同步。
//      未來若搬到 Supabase，請把 PRICES / TOURS / DEFAULT_ITEMS 改為從 API 載入。
// ============================================================

export type Season = "peak" | "low";
export type TgType = "PV" | "Group" | "Group6" | "None";

// 旺季：Dec-Jun, 淡季：Jul-Nov
export function isPeak(month: number): boolean {
  return month === 12 || (month >= 1 && month <= 6);
}

// ------------------------------------------------------------
// 售價表（每人 TWD）— 海龜團淡季不開團（low: null）
// ------------------------------------------------------------
type PaxPrice = Record<2 | 3 | 4 | 5 | 6 | 7, number>;
type SeasonPrice = { peak: PaxPrice; low: PaxPrice | null };

export const PRICES: Record<string, SeasonPrice> = {
  "海龜團": { peak: { 2: 29000, 3: 29000, 4: 29000, 5: 29000, 6: 29000, 7: 29000 }, low: null },
  "SOUL 1": {
    peak: { 2: 28000, 3: 27500, 4: 26500, 5: 25500, 6: 24500, 7: 24000 },
    low:  { 2: 26500, 3: 23500, 4: 22500, 5: 21500, 6: 20500, 7: 20000 },
  },
  "SOUL 2": {
    peak: { 2: 27000, 3: 26500, 4: 25500, 5: 24500, 6: 23500, 7: 22500 },
    low:  { 2: 24500, 3: 21500, 4: 21000, 5: 19500, 6: 19000, 7: 18500 },
  },
  "SOUL 3": {
    peak: { 2: 31000, 3: 30500, 4: 29500, 5: 28500, 6: 27500, 7: 27000 },
    low:  { 2: 28500, 3: 26500, 4: 25500, 5: 24500, 6: 23500, 7: 23000 },
  },
  "SOUL 4": {
    peak: { 2: 34500, 3: 34000, 4: 33500, 5: 32500, 6: 31500, 7: 31000 },
    low:  { 2: 30500, 3: 30000, 4: 29500, 5: 28500, 6: 27500, 7: 26000 },
  },
  "SOUL 5": {
    peak: { 2: 38000, 3: 37000, 4: 36000, 5: 35000, 6: 34000, 7: 33500 },
    low:  { 2: 34000, 3: 33000, 4: 32000, 5: 31000, 6: 30000, 7: 29500 },
  },
  "SOUL 6": {
    peak: { 2: 34000, 3: 32500, 4: 31500, 5: 30500, 6: 29500, 7: 29000 },
    low:  { 2: 31000, 3: 29500, 4: 28500, 5: 27500, 6: 26500, 7: 25000 },
  },
  "SOUL 7": {
    peak: { 2: 38500, 3: 37500, 4: 36500, 5: 35500, 6: 34500, 7: 34000 },
    low:  { 2: 34500, 3: 33500, 4: 32500, 5: 31500, 6: 30500, 7: 29000 },
  },
  "SOUL 8": {
    peak: { 2: 44200, 3: 43200, 4: 42200, 5: 41200, 6: 40200, 7: 39800 },
    low:  { 2: 40200, 3: 39200, 4: 38200, 5: 37200, 6: 36200, 7: 35800 },
  },
  "SOUL 9": {
    peak: { 2: 38500, 3: 37500, 4: 36500, 5: 35500, 6: 34500, 7: 34000 },
    low:  { 2: 34500, 3: 33500, 4: 32500, 5: 31500, 6: 30500, 7: 29000 },
  },
  "SOUL 10": {
    peak: { 2: 47000, 3: 46000, 4: 45000, 5: 44000, 6: 43000, 7: 42000 },
    low:  { 2: 43000, 3: 42000, 4: 41000, 5: 40000, 6: 39000, 7: 38000 },
  },
};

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
// 成本項目庫（淡季 contractDiscount: 0.65 = 65 折）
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
}

export const DEFAULT_ITEMS: CostItem[] = [
  // 機票
  { cat: "✈️ 機票", id: "f_mnl",     name: "MNL-ENI-MNL",   price: 16000, ccy: "TWD", type: "qty" },
  { cat: "✈️ 機票", id: "f_tpe_pps", name: "TPE-PPS",       price: 18000, ccy: "TWD", type: "qty" },
  { cat: "✈️ 機票", id: "f_crk",     name: "CRK-ENI-CRK",   price: 20000, ccy: "TWD", type: "qty" },

  // 包車
  { cat: "🚐 包車", id: "v_mnl",     name: "MNL接駁",       price: 1000,  ccy: "TWD", type: "check" },
  { cat: "🚐 包車", id: "v_pps_enl", name: "PPS-ENL",       price: 5500,  ccy: "TWD", type: "check" },
  { cat: "🚐 包車", id: "v_pps_mnl", name: "PPS-MNL拼車",   price: 700,   ccy: "TWD", type: "check" },

  // 住宿 - 鎮上
  { cat: "🏨 住宿（鎮上）", id: "h_s_twin",  name: "S Resort Twin/Double", price: 2500, ccy: "PHP", type: "qty", note: "晚" },
  { cat: "🏨 住宿（鎮上）", id: "h_s_ov",    name: "S Resort OV",          price: 5000, ccy: "PHP", type: "qty", note: "晚" },
  { cat: "🏨 住宿（鎮上）", id: "h_h_mv",    name: "H Hotel MV",           price: 3250, ccy: "PHP", type: "qty", note: "晚" },
  { cat: "🏨 住宿（鎮上）", id: "h_h_ov",    name: "H Hotel OV",           price: 3750, ccy: "PHP", type: "qty", note: "晚" },
  { cat: "🏨 住宿（鎮上）", id: "h_h_fm",    name: "H Hotel FM",           price: 2200, ccy: "PHP", type: "qty", note: "晚" },

  // 住宿 - LIO/PCL
  { cat: "🏝 住宿（LIO/PCL）", id: "h_pcl_ex_studio", name: "PCL Ex Studio",       price: 6000, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },
  { cat: "🏝 住宿（LIO/PCL）", id: "h_pcl_ex_loft",   name: "PCL Ex Loft (4人)",   price: 4000, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },
  { cat: "🏝 住宿（LIO/PCL）", id: "h_pcl_pres",      name: "PCL Presidenti Loft", price: 5950, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },

  // 住宿 - Nacpan
  { cat: "🌴 住宿（Nacpan）", id: "n_nbr",    name: "NBR (Nacpan Beach Resort)", price: 3250, ccy: "PHP", type: "qty", note: "晚" },
  { cat: "🌴 住宿（Nacpan）", id: "n_nbg",    name: "NBG (Nacpan Glamping)",     price: 3250, ccy: "PHP", type: "qty", note: "晚" },
  { cat: "🌴 住宿（Nacpan）", id: "n_villa",  name: "Villa",                     price: 3000, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },
  { cat: "🌴 住宿（Nacpan）", id: "n_villa_l",name: "Villa 樓中樓",              price: 4500, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },

  // 住宿 - J Hostel
  { cat: "🏚 住宿（J Hostel）", id: "j_bunk",   name: "Bunk",       price: 1100, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },
  { cat: "🏚 住宿（J Hostel）", id: "j_double", name: "Double",     price: 1225, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },
  { cat: "🏚 住宿（J Hostel）", id: "j_queen",  name: "Queen",      price: 1365, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },
  { cat: "🏚 住宿（J Hostel）", id: "j_fam34",  name: "Family 3-4", price: 1100, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },
  { cat: "🏚 住宿（J Hostel）", id: "j_fam56",  name: "Family 5-6", price: 980,  ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },

  // 住宿 - Casa Ceilie
  { cat: "🏡 住宿（Casa Ceilie）", id: "c_small",  name: "Small",       price: 1350, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },
  { cat: "🏡 住宿（Casa Ceilie）", id: "c_double", name: "Double/Twin", price: 1050, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },
  { cat: "🏡 住宿（Casa Ceilie）", id: "c_triple", name: "Triple/Quad", price: 900,  ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },
  { cat: "🏡 住宿（Casa Ceilie）", id: "c_5_8",    name: "5-8人房",     price: 770,  ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },

  // 假期/跨年
  { cat: "🎊 假期/跨年加價", id: "p_s",       name: "假期 S 加價",            price: 3370, ccy: "PHP", type: "qty", note: "晚" },
  { cat: "🎊 假期/跨年加價", id: "p_h_mv",    name: "假期 H MV 加價",         price: 5250, ccy: "PHP", type: "qty", note: "晚" },
  { cat: "🎊 假期/跨年加價", id: "p_h_ov",    name: "假期 H OV 加價",         price: 5625, ccy: "PHP", type: "qty", note: "晚" },
  { cat: "🎊 假期/跨年加價", id: "p_nacpan",  name: "假期 Nacpan 加價",       price: 5250, ccy: "PHP", type: "qty", note: "晚" },
  { cat: "🎊 假期/跨年加價", id: "p_ny_s",    name: "跨年 S Resort 加價",     price: 4000, ccy: "PHP", type: "qty", note: "晚" },

  // Sibaltan
  { cat: "🏖 住宿（Sibaltan）", id: "s_ursula", name: "Ursula", price: 1500, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },
  { cat: "🏖 住宿（Sibaltan）", id: "s_isla",   name: "Isla",   price: 6000, ccy: "PHP", type: "qty", note: "晚", contractDiscount: 0.65 },

  // PIG Island
  { cat: "🐷 PIG Island", id: "o_pig", name: "PIG Island (Isla)", price: 4830, ccy: "PHP", type: "qty", note: "次" },

  // Island Tour
  { cat: "🛥 Island Tour", id: "t_a",   name: "Tour A",   price: 1100, ccy: "PHP", type: "check" },
  { cat: "🛥 Island Tour", id: "t_b",   name: "Tour B",   price: 1200, ccy: "PHP", type: "check" },
  { cat: "🛥 Island Tour", id: "t_c",   name: "Tour C",   price: 1300, ccy: "PHP", type: "check" },
  { cat: "🛥 Island Tour", id: "t_d",   name: "Tour D",   price: 1100, ccy: "PHP", type: "check" },
  { cat: "🛥 Island Tour", id: "t_pvt", name: "Private Tour (per pax)", price: 2000, ccy: "PHP", type: "qty" },
  { cat: "🛥 Island Tour", id: "t_pvt2",name: "Private Tour ENI (per pax)", price: 2500, ccy: "PHP", type: "qty" },

  // 陸地活動
  { cat: "🌳 陸地活動", id: "il_inland", name: "Inland Tour",  price: 1100, ccy: "PHP", type: "check" },
  { cat: "🌳 陸地活動", id: "il_kitchen",name: "廚藝教室",     price: 1800, ccy: "PHP", type: "check" },
  { cat: "🌳 陸地活動", id: "il_zip",    name: "Zipline",      price: 1000, ccy: "PHP", type: "check" },
  { cat: "🌳 陸地活動", id: "il_box",    name: "拳擊",         price: 800,  ccy: "PHP", type: "check" },
  { cat: "🌳 陸地活動", id: "il_canopy", name: "Canopy Walk",  price: 650,  ccy: "PHP", type: "check" },
  { cat: "🌳 陸地活動", id: "il_kayak",  name: "叢林獨木舟",   price: 600,  ccy: "PHP", type: "check" },
  { cat: "🌳 陸地活動", id: "il_wf",     name: "Waterfall",    price: 300,  ccy: "PHP", type: "check" },
  { cat: "🌳 陸地活動", id: "il_wf_pkg", name: "Waterfall 包車+門票+午餐", price: 2300, ccy: "PHP", type: "check" },
  { cat: "🌳 陸地活動", id: "il_turtle", name: "海龜導覽活動", price: 1000, ccy: "PHP", type: "check" },

  // 潛水
  { cat: "🤿 潛水", id: "d_fd_2",   name: "FD 2 dives",  price: 4800, ccy: "PHP", type: "qty" },
  { cat: "🤿 潛水", id: "d_fd_3",   name: "FD 3 dives",  price: 5400, ccy: "PHP", type: "qty" },
  { cat: "🤿 潛水", id: "d_dsd_2",  name: "DSD 2 dives", price: 5200, ccy: "PHP", type: "qty" },
  { cat: "🤿 潛水", id: "d_dsd_3",  name: "DSD 3 dives", price: 6000, ccy: "PHP", type: "qty" },
  { cat: "🤿 潛水", id: "d_mobula", name: "Mobula 2 dives", price: 5000, ccy: "PHP", type: "qty" },

  // 遊艇
  { cat: "⛵ 遊艇", id: "y_10k", name: "Yacht + Lunch (高檔)", price: 10000, ccy: "PHP", type: "check" },
  { cat: "⛵ 遊艇", id: "y_6k5", name: "Yacht + Lunch (一般)", price: 6500,  ccy: "PHP", type: "check" },

  // Fee
  { cat: "💸 雜費", id: "fe_etdf",  name: "ETDF（出海證）", price: 400, ccy: "PHP", type: "check" },
  { cat: "💸 雜費", id: "fe_lag_a", name: "瀉湖税 A",       price: 450, ccy: "PHP", type: "check" },
  { cat: "💸 雜費", id: "fe_lag_d", name: "瀉湖税 D",       price: 500, ccy: "PHP", type: "check" },

  // 交通
  { cat: "🚌 交通", id: "tr_ap_t",  name: "Airport-Town",          price: 300, ccy: "PHP", type: "qty" },
  { cat: "🚌 交通", id: "tr_t_n",   name: "Town-Nacpan-AP (拼車)", price: 800, ccy: "PHP", type: "check" },
  { cat: "🚌 交通", id: "tr_pvt",   name: "Town-Nacpan-AP (PVT)",  price: 1600, ccy: "PHP", type: "check" },

  // Add-on / 餐
  { cat: "🍽 餐食 / Add-on", id: "a_mass",     name: "按摩卷/禮物",      price: 1000, ccy: "PHP", type: "check" },
  { cat: "🍽 餐食 / Add-on", id: "m_hc",       name: "H&C 中餐廳",       price: 1000, ccy: "PHP", type: "check" },
  { cat: "🍽 餐食 / Add-on", id: "m_pos",      name: "POS 午餐",         price: 1000, ccy: "PHP", type: "check" },
  { cat: "🍽 餐食 / Add-on", id: "m_meal",     name: "出海餐食",         price: 400,  ccy: "PHP", type: "qty", note: "次" },
  { cat: "🍽 餐食 / Add-on", id: "m_meal800",  name: "一餐餐標 (800)",   price: 800,  ccy: "PHP", type: "qty", note: "次" },
  { cat: "🍽 餐食 / Add-on", id: "m_meal1500", name: "一餐餐標 (1500)",  price: 1500, ccy: "PHP", type: "qty", note: "次" },
  { cat: "🍽 餐食 / Add-on", id: "m_nacd",     name: "Nacpan 浪漫晚餐",  price: 3000, ccy: "PHP", type: "check" },
];

// ------------------------------------------------------------
// 行程組合
// ------------------------------------------------------------
export interface Tour {
  days: number;
  route: string;
  tg: TgType;
  note?: string;
  items: Record<string, number>;
}

export const TOURS: Record<string, Tour> = {
  "海龜團": {
    days: 6, route: "2D Island 2D Nacpan", tg: "Group6",
    note: "併團（最少 6 人成行）",
    items: { h_s_twin: 3, n_nbr: 2, t_pvt: 2,
             fe_etdf: 1, fe_lag_a: 1, fe_lag_d: 1,
             m_hc: 1, m_pos: 1, m_meal: 2 },
  },
  "SOUL 1": {
    days: 5, route: "2D Island 1D Nacpan", tg: "PV",
    items: { h_s_twin: 3, n_nbg: 1, t_a: 1, t_b: 1,
             fe_etdf: 1, fe_lag_a: 1, il_canopy: 1,
             m_hc: 1, m_pos: 1, m_meal: 2 },
  },
  "SOUL 2": {
    days: 5, route: "3D Island", tg: "PV",
    items: { h_s_twin: 4, t_a: 1, t_b: 1, t_c: 1,
             fe_etdf: 1, fe_lag_a: 1, fe_lag_d: 1,
             m_hc: 1, m_meal: 3 },
  },
  "SOUL 3": {
    days: 5, route: "2D Island 1D Scuda", tg: "PV",
    items: { h_s_twin: 4, t_a: 1, t_c: 1, d_fd_3: 1,
             fe_etdf: 1, fe_lag_a: 1, m_hc: 1, m_meal: 2 },
  },
  "SOUL 4": {
    days: 5, route: "1D Island 1D PIG Island 1D Nacpan", tg: "PV",
    items: { h_s_twin: 3, n_nbg: 1, t_a: 1, o_pig: 1,
             fe_etdf: 1, fe_lag_a: 1,
             m_hc: 1, m_meal: 1, m_meal800: 2 },
  },
  "SOUL 5": {
    days: 6, route: "2D Island 1D Inland 1D Nacpan", tg: "PV",
    items: { h_s_twin: 4, n_nbg: 1, t_a: 1, t_c: 1, il_inland: 1,
             fe_etdf: 1, fe_lag_a: 1, fe_lag_d: 1,
             m_hc: 1, m_pos: 1, m_meal: 2, m_meal800: 1 },
  },
  "SOUL 6": {
    days: 6, route: "3D Island 1D Nacpan", tg: "PV",
    items: { h_s_twin: 4, n_nbg: 1, t_a: 1, t_b: 1, t_c: 1,
             il_canopy: 1,
             fe_etdf: 1, fe_lag_a: 1, fe_lag_d: 1,
             m_hc: 1, m_pos: 1, m_meal: 3 },
  },
  "SOUL 7": {
    days: 6, route: "2D Island 1D Scuda 1D Nacpan", tg: "PV",
    items: { h_s_twin: 4, n_nbg: 1, t_a: 1, t_c: 1, d_fd_3: 1,
             il_canopy: 1,
             fe_etdf: 1, fe_lag_a: 1, fe_lag_d: 1,
             m_hc: 1, m_pos: 1, m_meal: 2 },
  },
  "SOUL 8": {
    days: 6, route: "1D Island 1D Inland 1D East Scuda 1D Nacpan", tg: "PV",
    items: { h_s_twin: 3, n_nbg: 1, s_ursula: 1,
             t_a: 1, t_c: 1, d_fd_3: 1, il_inland: 1,
             fe_etdf: 1, fe_lag_a: 1,
             m_hc: 1, m_pos: 1, m_meal: 1, m_meal800: 2 },
  },
  "SOUL 9": {
    days: 6, route: "2D Island 1D PIG Island 1D Nacpan", tg: "PV",
    items: { h_s_twin: 3, n_nbg: 1, t_a: 1, t_c: 1, o_pig: 1,
             fe_etdf: 1, fe_lag_a: 1, fe_lag_d: 1,
             m_hc: 1, m_pos: 1, m_meal: 2, m_meal800: 1 },
  },
  "SOUL 10": {
    days: 7, route: "3D Island 1D Inland 1D Nacpan", tg: "PV",
    items: { h_s_twin: 5, n_nbg: 1, t_a: 1, t_c: 1, il_inland: 1,
             il_canopy: 1,
             fe_etdf: 1, fe_lag_a: 1, fe_lag_d: 1,
             m_hc: 1, m_pos: 1, m_meal: 3, m_meal800: 1 },
  },
};

// ------------------------------------------------------------
// 預設參數（與 quote.html 同步）
// ------------------------------------------------------------
export const DEFAULTS = {
  rate: 0.546,                  // TWD per PHP
  monthlyOpexTWD: 320000,       // 月固定成本（薪資+宿舍+廣告+雜支）
  monthlyPax: 50,               // 月平均成團人次
};

// 客製團毛利目標（旺季 50% / 淡季 45%，對齊現有套餐中位數）
export const SEASON_MARGIN = {
  peak: 0.50,
  low: 0.45,
};

// ------------------------------------------------------------
// 計算
// ------------------------------------------------------------
// Cloudbeds 即時價: { [legacy_item_id]: per pax / 每晚 (已套合約折扣 + 攤分到每人) }
// 由 useHotelLivePrices 從 /api/cloudbeds/rate 撈到, 覆蓋 DEFAULT_ITEMS 寫死的價.
export type LivePriceMap = Record<string, { perPaxPerNight: number }>;

// 取得實付單價: 優先 Cloudbeds 即時價, 沒有就用 DEFAULT_ITEMS (含 contractDiscount)
export function getEffectivePrice(item: CostItem, livePrices?: LivePriceMap): number {
  const live = livePrices?.[item.id];
  if (live) return live.perPaxPerNight;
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
  livePrices?: LivePriceMap,
): CostResult {
  let totalPHP = 0;
  let totalTWD = 0;
  const byCat: Record<string, number> = {};

  for (const [id, q] of Object.entries(qtyMap)) {
    if (!q) continue;
    const item = DEFAULT_ITEMS.find(it => it.id === id);
    if (!item) continue;
    const p = getEffectivePrice(item, livePrices);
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

// 給定團名 + 人數 + 月份，回傳建議售價、最低能報、以及（給 admin 用的）成本/毛利明細
export function getQuote(tourName: string, pax: number, month: number) {
  const tour = TOURS[tourName];
  const priceTbl = PRICES[tourName];
  if (!tour || !priceTbl) return null;

  const peak = isPeak(month);
  const seasonKey: Season = peak ? "peak" : "low";
  const priceEntry = priceTbl[seasonKey];

  if (!priceEntry) {
    return { available: false as const, peak, tour };
  }

  const paxKey = Math.min(7, Math.max(2, pax)) as 2 | 3 | 4 | 5 | 6 | 7;
  const suggested = priceEntry[paxKey];

  const cost = calcCost(tour.items, pax, tour.tg, tour.days, DEFAULTS.rate);
  const opexPP = opexPerPaxTWD(DEFAULTS.monthlyOpexTWD, DEFAULTS.monthlyPax);
  const minPrice = Math.round(cost.totalTWD + opexPP);

  const grossMargin = suggested > 0 ? (suggested - cost.totalTWD) / suggested : 0;
  const netMargin = suggested > 0 ? (suggested - cost.totalTWD - opexPP) / suggested : 0;

  return {
    available: true as const,
    peak,
    tour,
    suggested,
    minPrice,
    // admin only
    cost,
    opexPP,
    grossMargin,
    netMargin,
  };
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

// 對指定團名 × 季節，跑 2-7 人各別的合作試算（給快速報價的對照表用）
export function calcPartnerScenariosForTour(
  tourName: string,
  month: number,
  discount: number,
): PartnerScenario[] {
  const tour = TOURS[tourName];
  const priceTbl = PRICES[tourName];
  if (!tour || !priceTbl) return [];

  const peak = isPeak(month);
  const seasonKey: Season = peak ? "peak" : "low";
  const priceEntry = priceTbl[seasonKey];

  const opexPP = opexPerPaxTWD(DEFAULTS.monthlyOpexTWD, DEFAULTS.monthlyPax);
  const result: PartnerScenario[] = [];

  for (let p = 2; p <= 7; p++) {
    const pax = p as 2 | 3 | 4 | 5 | 6 | 7;
    const suggested = priceEntry?.[pax];
    if (!suggested) {
      result.push({ pax, suggested: 0, partnerSell: 0, netProfit: 0, netMargin: 0, available: false });
      continue;
    }
    const cost = calcCost(tour.items, p, tour.tg, tour.days, DEFAULTS.rate);
    const minPrice = cost.totalTWD + opexPP;
    const { partnerSell, netProfit, netMargin } = calcPartnerNet(suggested, minPrice, discount);
    result.push({ pax: p, suggested, partnerSell, netProfit, netMargin, available: true });
  }
  return result;
}

// 對客製團跑 2-7 人各別的合作試算（每個 pax 重新算成本/建議價）
export function calcPartnerScenariosForCustom(
  args: {
    items: Record<string, number>;
    tgType: TgType;
    tgDays: number;
    month: number;
    discount: number;
    livePrices?: LivePriceMap;
  },
): PartnerScenario[] {
  const { items, tgType, tgDays, month, discount, livePrices } = args;
  const result: PartnerScenario[] = [];

  for (let p = 2; p <= 7; p++) {
    const q = getCustomQuote({ items, pax: p, tgType, tgDays, month, livePrices });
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

// 客製團報價：傳入項目清單 / 人數 / 導遊 / 月份，回算售價建議
export function getCustomQuote(args: {
  items: Record<string, number>;
  pax: number;
  tgType: TgType;
  tgDays: number;
  month: number;
  livePrices?: LivePriceMap;
}) {
  const { items, pax, tgType, tgDays, month, livePrices } = args;
  const peak = isPeak(month);
  const seasonKey: Season = peak ? "peak" : "low";
  const targetMargin = SEASON_MARGIN[seasonKey];

  const cost = calcCost(items, pax, tgType, tgDays, DEFAULTS.rate, livePrices);
  const opexPP = opexPerPaxTWD(DEFAULTS.monthlyOpexTWD, DEFAULTS.monthlyPax);
  const minPrice = Math.round(cost.totalTWD + opexPP);

  // 建議售價：要達到 targetMargin 毛利率 → sell = cost / (1 - margin)
  // 用「成本 + opex」當基底（保證淨利也健康），更保守
  const baseForMargin = cost.totalTWD + opexPP;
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
