"use client";

import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Copy, Handshake,
  Plane, Truck, Hotel as HotelIcon, Sailboat, Trees, Waves, Ship,
  Coins, Bus, UtensilsCrossed, PiggyBank, Calendar, Tag,
  Sparkles, Gift, Camera, Ticket, Music, Wine, Cake, Heart,
  CheckCircle2, AlertTriangle, XCircle, BarChart3, Lock,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { naturalSortByCode } from "@/lib/natural-sort";
import { DEFAULTS, GUIDE_DAY_RATE_TWD, pickSeasonRows } from "@/lib/quote-data";
import type { PartnerScenario, CostItem } from "@/lib/quote-data";

export const PARTNER_DISCOUNT_KEY = "elnido_quote_partner_discount";

export const PAX_OPTIONS = [2, 3, 4, 5, 6, 7] as const;
export const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export const TG_LABEL: Record<string, string> = {
  PV: "私人團",
  Group6: "併團",
  Group: "拼團",
  None: "—",
};

export function ExportDialog({
  open,
  onOpenChange,
  text,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  text: string;
}) {
  async function copyToClipboard() {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("已複製到剪貼簿");
    } catch {
      const ta = document.getElementById("export-textarea") as HTMLTextAreaElement | null;
      ta?.select();
      document.execCommand("copy");
      toast.success("已複製");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-lg flex-col">
        <DialogHeader>
          <DialogTitle>報價單</DialogTitle>
        </DialogHeader>
        <Textarea
          id="export-textarea"
          value={text}
          readOnly
          className="min-h-0 flex-1 resize-none overflow-auto font-mono text-xs"
        />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            關閉
          </Button>
          <Button onClick={copyToClipboard} className="bg-[#74a2b4] hover:bg-[#5e8a9c]">
            <Copy className="mr-1.5 h-4 w-4" />
            複製
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// 顯示成本/毛利明細（admin 才看到）
export function AdminBreakdown({
  cost,
  opexPP,
  grossMargin,
  netMargin,
  pax,
  tgInfo,
}: {
  cost: { totalTWD: number; totalPHP: number; byCat: Record<string, number>; tgPhp: number };
  opexPP: number;
  grossMargin: number;
  netMargin: number;
  pax: number;
  tgInfo?: { tgType: string; days: number; perDayPhp: number };
}) {
  const fmtPhp = (n: number) => `₱${Math.round(n).toLocaleString()}`;
  const fmtTwd = (n: number) => `NT$${Math.round(n).toLocaleString()}`;

  const gpColor = grossMargin >= 0.4 ? "text-emerald-700" : grossMargin >= 0.3 ? "text-amber-700" : "text-rose-700";
  const npColor = netMargin >= 0.15 ? "text-emerald-700" : netMargin >= 0 ? "text-amber-700" : "text-rose-700";

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="mb-3 flex items-center gap-2">
        <Lock className="h-4 w-4 text-slate-500" />
        <span className="text-sm font-bold text-slate-800">內部成本明細</span>
        <span className="text-[10px] text-slate-400">（Admin）</span>
      </div>
      <div className="grid gap-2 text-xs sm:grid-cols-2">
        <div className="rounded border border-slate-100 bg-slate-50/50 px-2 py-1.5">
          <span className="text-muted-foreground">每人成本（PHP）</span>
          <div className="font-semibold">{fmtPhp(cost.totalPHP)}</div>
        </div>
        <div className="rounded border border-slate-100 bg-slate-50/50 px-2 py-1.5">
          <span className="text-muted-foreground">每人成本（TWD）</span>
          <div className="font-semibold">{fmtTwd(cost.totalTWD)}</div>
        </div>
        <div className="rounded border border-slate-100 bg-slate-50/50 px-2 py-1.5">
          <span className="text-muted-foreground">毛利率（不含攤分）</span>
          <div className={`font-semibold ${gpColor}`}>{(grossMargin * 100).toFixed(1)}%</div>
        </div>
        <div className="rounded border border-slate-100 bg-slate-50/50 px-2 py-1.5">
          <span className="text-muted-foreground">淨利率（含攤分）</span>
          <div className={`font-semibold ${npColor}`}>{(netMargin * 100).toFixed(1)}%</div>
        </div>
        <div className="rounded border border-slate-100 bg-slate-50/50 px-2 py-1.5 sm:col-span-2">
          <span className="text-muted-foreground">每人攤分固定成本</span>
          <div className="font-semibold">{fmtTwd(opexPP)} / 人</div>
        </div>
      </div>

      {Object.keys(cost.byCat).length > 0 && (
        <div className="mt-3 border-t border-slate-200 pt-2">
          <div className="mb-1 text-[11px] font-semibold text-slate-600">類別小計（PHP 等值）</div>
          <div className="grid gap-1 text-[11px] sm:grid-cols-2">
            {Object.entries(cost.byCat).map(([cat, php]) => (
              <div key={cat} className="flex justify-between rounded border border-slate-100 bg-slate-50/50 px-2 py-1">
                <span className="text-muted-foreground">{cat}</span>
                <span className="font-medium">{fmtPhp(php)}</span>
              </div>
            ))}
            {tgInfo && cost.tgPhp > 0 && (
              <div className="flex justify-between rounded border border-slate-100 bg-slate-50/50 px-2 py-1">
                <span className="text-muted-foreground">
                  導遊 {tgInfo.tgType}/{pax}人/{tgInfo.days}天 × ₱{tgInfo.perDayPhp}
                </span>
                <span className="font-medium">{fmtPhp(cost.tgPhp)}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// 合作扣減（Admin 試算同業/合作旅行社報價）
// ============================================================
// 給定當前 pax 的原售價 + 合作試算對照表，admin 輸入「每人扣減多少」
// 即時看到合作價、合作淨利率、各人數對照表 + 健康燈號。
// ================================================================
// Hotel accommodation items (動態從 hotel_room_types 主檔生 CostItem)
// ================================================================
//
// 流程:
//   1. mount 時撈所有 hotel_room_types + 父 hotel_properties (一次)
//   2. 用 fallback_price / pax_per_room × contract_discount 算出 per-pax-per-night 預設價
//   3. 對 activeQtyMap 裡 qty > 0 的項目, 並行打 /api/cloudbeds/rate 換成 Cloudbeds 即時價
//   4. 回傳整套 CostItem[] (含 _accommodation metadata) 給 custom-quote 跟 DEFAULT_ITEMS 合併用
//
// 為什麼 qty=0 不打 API:
//   假設使用者飯店主檔 50+ 房型, 每次切日期都 fetch 50 次太重.
//   qty=0 顯示 fallback 價就好, 使用者實際選了 (qty>0) 才查 Cloudbeds.
type AccommodationRow = {
  id: string;
  legacy_item_id: string | null;        // 對應 quote-data.ts 內 TOURS 的住宿 id (h_s_twin 等)
  name: string;
  ccy: "PHP" | "TWD";
  fallback_price: number;
  pax_per_room: number;
  hotel_properties: {
    name: string;
    contract_discount: number;
    is_active: boolean;
  } | null;
};

interface LiveOverride {
  price: number;
  source: "cloudbeds_api" | "cloudbeds_cache" | "fallback";
  rawRatePerPax: number;
  warning?: string;
}

export function useHotelAccommodationItems({
  checkInDate,
  activeQtyMap,
}: {
  checkInDate: string;                // 'YYYY-MM-DD' 或 ''
  activeQtyMap: Record<string, number>; // 客製報價 items state, 用來決定要 fetch 哪些
}): {
  items: CostItem[];
  loading: boolean;
  hasFallback: boolean;
  ready: boolean;
} {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<AccommodationRow[] | null>(null);
  const [overrides, setOverrides] = useState<Record<string, LiveOverride>>({});
  const [loading, setLoading] = useState(false);

  // 1. 一次撈所有 hotel_room_types + 父 hotel_properties
  useEffect(() => {
    let cancelled = false;
    supabase
      .from("hotel_room_types")
      .select("id, legacy_item_id, name, ccy, fallback_price, pax_per_room, hotel_properties!inner(name, contract_discount, is_active)")
      .eq("is_active", true)
      .order("display_order", { ascending: true })
      .then(({ data }) => {
        if (cancelled) return;
        // Supabase TypeGen 把 join 推成 array, 但 FK 是 many-to-one 實際是單筆.
        // 過濾父 property 已停用的, 再 cast 成正確型別.
        const all = (data ?? []) as unknown as AccommodationRow[];
        const filtered = all.filter((r) => r.hotel_properties?.is_active !== false);
        setRows(filtered);
      });
    return () => { cancelled = true; };
  }, [supabase]);

  // 對外 id: 優先用 legacy_item_id (對得上 TOURS 套餐定義的 h_s_twin 等),
  // 沒設才用 UUID. 內部 fetch 仍要 hotel_room_types.id (UUID), 透過 idToUuid 對應.
  const externalId = (r: AccommodationRow) => r.legacy_item_id || r.id;
  const idToUuid = useMemo(() => {
    if (!rows) return new Map<string, string>();
    return new Map(rows.map((r) => [externalId(r), r.id]));
  }, [rows]);

  // 2. 計算 base items (fallback 價, qty=0 顯示用)
  const baseItems: CostItem[] = useMemo(() => {
    if (!rows) return [];
    return rows.map((r) => {
      const property = r.hotel_properties;
      const discount = Number(property?.contract_discount ?? 1);
      const pax = Math.max(1, Number(r.pax_per_room));
      const rawPerPax = Number(r.fallback_price) / pax;
      const eff = rawPerPax * discount;
      return {
        cat: `住宿（${property?.name ?? "未知"}）`,
        id: externalId(r),
        name: r.name,
        price: eff,                     // per-pax-per-night, 已套合約折扣
        ccy: r.ccy,
        type: "qty",
        note: "晚",
        _accommodation: {
          source: "fallback",
          rawRatePerPax: rawPerPax,
          contractDiscount: discount,
          propertyName: property?.name ?? "",
        },
      };
    });
  }, [rows]);

  // 3. 算依賴 key (有 qty>0 + 屬於主檔的 id 排序 join, 用對外 id)
  const activeIdsKey = useMemo(() => {
    if (!rows) return "";
    const known = new Set(rows.map(externalId));
    return Object.entries(activeQtyMap)
      .filter(([id, q]) => q > 0 && known.has(id))
      .map(([id]) => id)
      .sort()
      .join(",");
  }, [activeQtyMap, rows]);

  // 4. fetch live prices
  useEffect(() => {
    if (!checkInDate || !activeIdsKey) {
      setOverrides({});
      return;
    }
    const ids = activeIdsKey.split(",").filter(Boolean);
    let cancelled = false;
    setLoading(true);

    const checkOutDate = new Date(new Date(checkInDate).getTime() + 86400000)
      .toISOString().slice(0, 10);

    Promise.all(
      ids.map(async (id): Promise<readonly [string, LiveOverride | null]> => {
        try {
          const uuid = idToUuid.get(id) ?? id;
          const res = await fetch(
            `/api/cloudbeds/rate?room_type_id=${uuid}&check_in=${checkInDate}&check_out=${checkOutDate}`,
          );
          if (!res.ok) return [id, null] as const;
          const data = await res.json();
          if (typeof data.per_pax_per_night !== "number") return [id, null] as const;
          const pax = Math.max(1, Number(data.pax_per_room ?? 1));
          return [id, {
            price: Number(data.per_pax_per_night),
            source: data.source,
            rawRatePerPax: Number(data.rate_per_night) / pax,
            warning: data.warning,
          }] as const;
        } catch {
          return [id, null] as const;
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      const next: Record<string, LiveOverride> = {};
      for (const [id, ov] of results) if (ov) next[id] = ov;
      setOverrides(next);
      setLoading(false);
    });

    return () => { cancelled = true; };
  }, [activeIdsKey, checkInDate]);

  // 5. 把 overrides 套到 baseItems 上
  const items = useMemo<CostItem[]>(() => {
    return baseItems.map((it) => {
      const ov = overrides[it.id];
      if (!ov || !it._accommodation) return it;
      return {
        ...it,
        price: ov.price,
        _accommodation: {
          ...it._accommodation,
          source: ov.source,
          rawRatePerPax: ov.rawRatePerPax,
          warning: ov.warning,
        },
      };
    });
  }, [baseItems, overrides]);

  const hasFallback = Object.values(overrides).some((ov) => ov.source === "fallback");
  return { items, loading, hasFallback, ready: rows !== null };
}

// ================================================================
// useQuoteItems — 從 service_items.quote_visible=true 載入報價試算用項目
// (機票/包車/活動/餐食/雜費/...). 住宿走 useHotelAccommodationItems, 不在這.
// admin 在 /masters/service-items 改 cost_price 即時生效.
// 註: 原 quote_default_price + quote_currency 跟 cost_price + cost_currency 概念重疊,
//     已合併到 cost_*. quote_default_price + quote_currency 是 orphan column.
// ================================================================
interface QuoteItemRow {
  id: string;
  code: string;
  name: string;
  cost_price: number | null;
  cost_currency: "PHP" | "TWD" | null;
  quote_type: "qty" | "check" | null;
  quote_note: string | null;
  quote_contract_discount: number | null;
  quote_category: string | null;
  quote_display_order: number | null;
}

export function useQuoteItems(): { items: CostItem[]; ready: boolean } {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<QuoteItemRow[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from("service_items")
      .select("id, code, name, cost_price, cost_currency, quote_type, quote_note, quote_contract_discount, quote_category, quote_display_order")
      .eq("quote_visible", true)
      .eq("active", true)
      .order("quote_category", { ascending: true })
      .order("quote_display_order", { ascending: true })
      .then(({ data }) => {
        if (cancelled) return;
        setRows((data ?? []) as QuoteItemRow[]);
      });
    return () => { cancelled = true; };
  }, [supabase]);

  const items: CostItem[] = useMemo(() => {
    if (!rows) return [];
    return rows
      .filter((r) => r.cost_price != null && r.cost_currency && r.quote_type && r.quote_category)
      .map((r) => ({
        cat: r.quote_category!,
        id: r.code,
        name: r.name,
        price: Number(r.cost_price),
        ccy: r.cost_currency!,
        type: r.quote_type!,
        note: r.quote_note ?? undefined,
        contractDiscount: r.quote_contract_discount ?? undefined,
      }));
  }, [rows]);

  return { items, ready: rows !== null };
}

// ================================================================
// useTourTypePricing — 快速報價用. 從 DB 載入:
//   - tour_types (套餐主檔)
//   - tour_type_templates + service_items (套餐結構, 算成本用)
//   - service_item_prices (售價, 按 tour × pax × 日期 區間查)
//
// 提供:
//   - tourTypes: 套餐清單 (給 UI 選團型用)
//   - getSellPrice(tourTypeId, pax, month): 整套售價
//       (sum service_item_prices.unit_price for matching rows)
//   - getCost(tourTypeId, pax, rate): 整套成本 (PHP, per-pax)
//       按 unit_type 攤分: pax → cost×qty / day,round → cost×qty/pax / room_night → cost×qty/pax
// ================================================================
export interface TourTypeDB {
  id: string;
  code: string;
  name: string;
  duration_days: number | null;
  duration_nights: number | null;
  default_hotel_room_type_id: string | null;
}

interface HotelRoomTypeForCost {
  id: string;
  legacy_item_id: string | null;
  name: string;
  ccy: "PHP" | "TWD";
  fallback_price: number;
  pax_per_room: number;
  hotel_properties: { name: string } | null;
}

interface TourHotelNightRow {
  tour_type_id: string;
  night_number: number;
  hotel_room_type_id: string;
}

interface ServiceItemPriceRow {
  service_item_id: string;
  tour_type_id: string | null;
  tier_min: number;
  tier_max: number | null;
  unit_price: number;
  currency: "PHP" | "TWD";
  effective_from: string;
  effective_to: string;
}

interface TourTemplateRow {
  tour_type_id: string;
  service_item_id: string;
  quantity_ratio: number;
  service_items: {
    code: string;
    name: string;
    unit_type: string;
    cost_price: number | null;
    cost_currency: "PHP" | "TWD" | null;
  } | null;
}

export interface TourCostBreakdownItem {
  code: string;
  name: string;
  unit_type: string;
  perPaxPHP: number;     // 攤分後的 per-pax PHP 成本
  source: "ok" | "missing_cost";
}

export interface TourCostResult {
  perPaxPHP: number;
  totalPHP: number;
  items: TourCostBreakdownItem[];
  missingCount: number;  // 沒填 cost_price 的項目數 (admin 提示用)
}

// 報價成本參數 (來自 quote_config 單列表; 載入前用 quote-data 的 DEFAULTS 當 fallback)
export interface OpexItem { label: string; amount: number }
export interface QuoteConfig {
  monthlyOpexTWD: number;  // 月固定成本合計 (= opexItems 加總)
  monthlyPax: number;
  rate: number;            // TWD per PHP
  guideDayRate: number;    // 導遊費 TWD/天 (整團)
  opexItems: OpexItem[];   // 固定成本明細
}
const DEFAULT_OPEX_ITEMS: OpexItem[] = [
  { label: "管理(你本人)", amount: 60000 },
  { label: "行銷", amount: 10000 },
  { label: "客服", amount: 28000 },
  { label: "宿舍/廣告/雜支", amount: 64000 },
]; // 合計 162,000
export const DEFAULT_QUOTE_CONFIG: QuoteConfig = {
  monthlyOpexTWD: 162000,
  monthlyPax: DEFAULTS.monthlyPax,
  rate: DEFAULTS.rate,
  guideDayRate: GUIDE_DAY_RATE_TWD,
  opexItems: DEFAULT_OPEX_ITEMS,
};

export function sumOpex(items: OpexItem[]): number {
  return items.reduce((s, i) => s + (Number(i.amount) || 0), 0);
}

export function useTourTypePricing() {
  const supabase = useMemo(() => createClient(), []);
  const [tourTypes, setTourTypes] = useState<TourTypeDB[] | null>(null);
  const [templates, setTemplates] = useState<TourTemplateRow[] | null>(null);
  const [prices, setPrices] = useState<ServiceItemPriceRow[] | null>(null);
  const [rooms, setRooms] = useState<HotelRoomTypeForCost[] | null>(null);
  const [hotelNights, setHotelNights] = useState<TourHotelNightRow[] | null>(null);
  const [cfg, setCfg] = useState<QuoteConfig>(DEFAULT_QUOTE_CONFIG);

  // 載入可調成本參數 (quote_config). 表不存在/沒資料 → 保持 DEFAULT.
  useEffect(() => {
    let cancelled = false;
    supabase.from("quote_config").select("*").eq("id", 1).maybeSingle().then(({ data }) => {
      if (cancelled || !data) return;
      const items: OpexItem[] = Array.isArray(data.opex_items)
        ? data.opex_items.map((i: { label?: string; amount?: number }) => ({ label: String(i.label ?? ""), amount: Number(i.amount) || 0 }))
        : [];
      setCfg({
        monthlyOpexTWD: items.length ? sumOpex(items) : Number(data.monthly_opex_twd),
        monthlyPax: Number(data.monthly_pax),
        rate: Number(data.rate_twd_per_php),
        guideDayRate: Number(data.guide_day_rate_twd),
        opexItems: items,
      });
    });
    return () => { cancelled = true; };
  }, [supabase]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      supabase.from("tour_types")
        .select("id, code, name, duration_days, duration_nights, default_hotel_room_type_id")
        .eq("active", true)
        .neq("code", "CUSTOM")    // CUSTOM 在客製模式, 不在快速報價列
        .order("code"),
      supabase.from("tour_type_templates")
        .select("tour_type_id, service_item_id, quantity_ratio, service_items(code, name, unit_type, cost_price, cost_currency)"),
      supabase.from("service_item_prices")
        .select("service_item_id, tour_type_id, tier_min, tier_max, unit_price, currency, effective_from, effective_to"),
      supabase.from("hotel_room_types")
        .select("id, legacy_item_id, name, ccy, fallback_price, pax_per_room, hotel_properties!inner(name)"),
      supabase.from("tour_type_hotel_nights")
        .select("tour_type_id, night_number, hotel_room_type_id"),
    ]).then(([ttRes, tmplRes, prRes, roomRes, nightRes]) => {
      if (cancelled) return;
      setTourTypes(naturalSortByCode((ttRes.data ?? []) as TourTypeDB[]));
      setTemplates((tmplRes.data ?? []) as unknown as TourTemplateRow[]);
      setPrices((prRes.data ?? []) as ServiceItemPriceRow[]);
      setRooms((roomRes.data ?? []) as unknown as HotelRoomTypeForCost[]);
      setHotelNights((nightRes.data ?? []) as TourHotelNightRow[]);
    });
    return () => { cancelled = true; };
  }, [supabase]);

  function getSellPrice(tourTypeId: string, pax: number, month: number): { price: number; currency: "PHP" | "TWD" } | null {
    if (!prices) return null;
    // 依「月份→季節」挑價 (不看年份, 永久有效); 全年價當 fallback
    const paxRows = prices.filter(p =>
      p.tour_type_id === tourTypeId &&
      pax >= p.tier_min &&
      (p.tier_max == null || pax <= p.tier_max)
    );
    const rows = pickSeasonRows(paxRows, month);
    if (rows.length === 0) return null;
    const sum = rows.reduce((acc, r) => acc + Number(r.unit_price), 0);
    return { price: sum, currency: rows[0].currency };
  }

  function getCost(tourTypeId: string, pax: number, rate: number): TourCostResult | null {
    if (!templates || !tourTypes) return null;
    const tour = tourTypes.find(t => t.id === tourTypeId);
    const rows = templates.filter(t => t.tour_type_id === tourTypeId);
    const items: TourCostBreakdownItem[] = [];
    let totalPHP = 0;

    // 1. template 內項目 (非住宿)
    for (const t of rows) {
      const si = t.service_items;
      if (!si) continue;
      const qty = Number(t.quantity_ratio);
      if (si.cost_price == null || !si.cost_currency) {
        items.push({ code: si.code, name: si.name, unit_type: si.unit_type, perPaxPHP: 0, source: "missing_cost" });
        continue;
      }
      // per-pax cost (1 人份):
      //   pax       → cost × qty (qty 是次數, 已是 per-pax)
      //   day/round → cost × qty / pax (整體攤分)
      //   room_night→ cost × qty / pax (簡化, 之後接 hotel_room_types 再精算)
      const isPax = si.unit_type === "pax";
      const perPaxNative = isPax
        ? Number(si.cost_price) * qty
        : (Number(si.cost_price) * qty) / Math.max(1, pax);
      const perPaxPHP = si.cost_currency === "PHP" ? perPaxNative : perPaxNative / rate;
      items.push({ code: si.code, name: si.name, unit_type: si.unit_type, perPaxPHP, source: "ok" });
      totalPHP += perPaxPHP;
    }

    // 2. 住宿成本 — 從 tour_type_hotel_nights 逐晚累加
    //    每晚 perPaxNight = fallback_price / pax_per_room
    if (tour) {
      const nights = Number(tour.duration_nights ?? 0);
      if (nights > 0) {
        const myNights = (hotelNights ?? []).filter(n => n.tour_type_id === tour.id);
        const nightMap = new Map(myNights.map(n => [n.night_number, n.hotel_room_type_id]));

        for (let nn = 1; nn <= nights; nn++) {
          const roomId = nightMap.get(nn);
          if (!roomId) {
            items.push({ code: `[住宿 N${nn}]`, name: "(未設, 去 /masters/tour-types 設定)", unit_type: "room_night", perPaxPHP: 0, source: "missing_cost" });
            continue;
          }
          const room = rooms?.find(r => r.id === roomId);
          if (!room) {
            items.push({ code: `[住宿 N${nn}]`, name: "(房型已刪除)", unit_type: "room_night", perPaxPHP: 0, source: "missing_cost" });
            continue;
          }
          if (!room.fallback_price || room.fallback_price <= 0) {
            const hotelName = room.hotel_properties?.name ?? "?";
            items.push({ code: `[住宿 N${nn}]`, name: `${hotelName} - ${room.name} (未設 fallback_price)`, unit_type: "room_night", perPaxPHP: 0, source: "missing_cost" });
            continue;
          }
          const ppr = Math.max(1, Number(room.pax_per_room));
          const perPaxNightNative = Number(room.fallback_price) / ppr;
          const perPaxNightPHP = room.ccy === "PHP" ? perPaxNightNative : perPaxNightNative / rate;
          const hotelName = room.hotel_properties?.name ?? "?";
          items.push({ code: `[住宿 N${nn}]`, name: `${hotelName} - ${room.name}`, unit_type: "room_night", perPaxPHP: perPaxNightPHP, source: "ok" });
          totalPHP += perPaxNightPHP;
        }
      }
    }

    // 3. 導遊費 — 整團 TWD/天 (含小幫手攤平), 按天數 ÷ 人數攤到每人.
    //    多日團: 導遊天數 = 晚數; 日遊(0晚): 算 1 天. 費率來自 quote_config (可在矩陣頁編輯).
    //    (320K opex 不含正導薪水, 故在此另計)
    if (tour && cfg.guideDayRate > 0) {
      const nights = Number(tour.duration_nights ?? 0);
      const guideDays = nights > 0 ? nights : 1;       // 日遊 0 晚 → 算 1 天導遊
      const unit = nights > 0 ? "晚" : "天";
      const guidePerPaxPHP = (cfg.guideDayRate * guideDays) / Math.max(1, pax) / rate;
      items.push({
        code: "[導遊]",
        name: `導遊費 ${guideDays}${unit} × ${cfg.guideDayRate}/天 ÷ ${pax}人`,
        unit_type: "day",
        perPaxPHP: guidePerPaxPHP,
        source: "ok",
      });
      totalPHP += guidePerPaxPHP;
    }

    return {
      perPaxPHP: totalPHP,
      totalPHP: totalPHP * pax,
      items,
      missingCount: items.filter(i => i.source === "missing_cost").length,
    };
  }

  // 給客製模式「載入套餐基底」用: 把 tour_type_templates 內項目轉成 {service_item.code: qty}
  // 同個 service_item 多筆 (跨天) 會 qty 累加. 另外把住宿從 tour_type_hotel_nights 按房型聚合帶入.
  function getPresetItems(tourTypeId: string): Record<string, number> {
    if (!templates) return {};
    const out: Record<string, number> = {};
    for (const t of templates) {
      if (t.tour_type_id !== tourTypeId) continue;
      const code = t.service_items?.code;
      if (!code) continue;
      out[code] = (out[code] ?? 0) + Number(t.quantity_ratio);
    }
    // 住宿: 從 tour_type_hotel_nights 按 hotel_room_type_id 聚合, 沒設就用 default_hotel_room_type_id × duration_nights.
    // 注意: hotelItems 對外的 id 是 legacy_item_id || UUID (相容舊 TOURS h_s_twin 等), 寫入時要對齊.
    const tour = tourTypes?.find(t => t.id === tourTypeId);
    const roomExternalId = (uuid: string) => {
      const r = rooms?.find(x => x.id === uuid);
      return r?.legacy_item_id || uuid;
    };
    const myNights = (hotelNights ?? []).filter(n => n.tour_type_id === tourTypeId);
    if (myNights.length > 0) {
      for (const n of myNights) {
        if (!n.hotel_room_type_id) continue;
        const eid = roomExternalId(n.hotel_room_type_id);
        out[eid] = (out[eid] ?? 0) + 1;
      }
    } else if (tour?.default_hotel_room_type_id && tour.duration_nights) {
      const eid = roomExternalId(tour.default_hotel_room_type_id);
      out[eid] = Number(tour.duration_nights);
    }
    return out;
  }

  return {
    tourTypes,
    ready: tourTypes !== null && templates !== null && prices !== null && rooms !== null && hotelNights !== null,
    getSellPrice,
    getPresetItems,
    getCost,
    cfg,
  };
}

// ================================================================
// NumberInput - 千分位顯示的 number input.
// 平常顯示 "1,500", focus 時顯示 raw "1500" 方便編輯, blur 後重新格式化.
// 整數 only (qty/days/discount 都是整數).
// ================================================================
export function NumberInput({
  value,
  onChange,
  min,
  max,
  className,
  placeholder,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  className?: string;
  placeholder?: string;
}) {
  const [focused, setFocused] = useState(false);
  const display = focused ? String(value) : value.toLocaleString();
  return (
    <Input
      type="text"
      inputMode="numeric"
      value={display}
      placeholder={placeholder}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        const stripped = e.target.value.replace(/[^\d]/g, "");
        let n = stripped === "" ? 0 : Number(stripped);
        if (min != null && n < min) n = min;
        if (max != null && n > max) n = max;
        onChange(n);
      }}
      className={className}
    />
  );
}

// discount 值會記在 localStorage（per-browser），跨 tab/重整都記住。
export function usePartnerDiscount(): [number, (n: number) => void] {
  const [discount, setDiscount] = useState(0);
  // 第一次 mount 時讀 localStorage
  useEffect(() => {
    if (typeof window === "undefined") return;
    const v = window.localStorage.getItem(PARTNER_DISCOUNT_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (v) setDiscount(Number(v) || 0);
  }, []);
  const set = (n: number) => {
    setDiscount(n);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(PARTNER_DISCOUNT_KEY, String(n));
    }
  };
  return [discount, set];
}

export function PartnerDiscount({
  discount,
  onChange,
  scenarios,
  currentPax,
}: {
  discount: number;   // 內部一律存 TWD
  onChange: (n: number) => void;
  scenarios: PartnerScenario[];
  currentPax: number;
}) {
  const fmt = (n: number) => `NT$${Math.round(n).toLocaleString()}`;
  const current = scenarios.find(s => s.pax === currentPax) ?? scenarios[0];

  // 幣別切換（純顯示用，內部 discount 永遠是 TWD）
  const [currency, setCurrency] = useState<"TWD" | "PHP">("TWD");
  // 顯示值：discount 是 TWD，PHP 模式時換算成 PHP 顯示
  const displayValue = currency === "TWD" ? discount : Math.round(discount / DEFAULTS.rate);

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="mb-3 flex items-center gap-2">
        <Handshake className="h-4 w-4 text-[#5d8a9c]" />
        <span className="text-sm font-bold text-slate-800">合作扣減</span>
        <span className="text-[10px] text-slate-400">（Admin）</span>
      </div>

      <div className="mb-2 flex items-center gap-2">
        <span className="text-xs text-muted-foreground">每人扣減</span>
        {/* 幣別切換 TWD / PHP */}
        <div className="flex overflow-hidden rounded-md border border-slate-200 text-[11px]">
          <button
            type="button"
            onClick={() => setCurrency("TWD")}
            className={`px-2 py-1 ${currency === "TWD" ? "bg-[#74a2b4] text-white" : "bg-white text-slate-500"}`}
          >TWD</button>
          <button
            type="button"
            onClick={() => setCurrency("PHP")}
            className={`px-2 py-1 ${currency === "PHP" ? "bg-[#74a2b4] text-white" : "bg-white text-slate-500"}`}
          >PHP</button>
        </div>
        <NumberInput
          min={0}
          value={displayValue}
          onChange={(n) => onChange(currency === "TWD" ? n : Math.round(n * DEFAULTS.rate))}
          className="h-7 w-28 text-right text-xs"
          placeholder={currency === "TWD" ? "例：2,000" : "例：3,700"}
        />
      </div>

      {discount > 0 && current?.available && (
        <div className="mb-2 rounded border border-slate-200 bg-slate-50/50 p-2 text-xs">
          <div className="font-semibold">
            合作價（{currentPax} 人）：<span className="text-[#3b5b6e]">{fmt(current.partnerSell)}</span> / 人
          </div>
          <div className="text-muted-foreground">
            合作淨利 {fmt(current.netProfit)} / 人 · 整團 {fmt(current.netProfit * currentPax)} ·{" "}
            <span
              className={
                current.netMargin >= 0.15
                  ? "font-semibold text-emerald-700"
                  : current.netMargin >= 0
                  ? "font-semibold text-amber-700"
                  : "font-semibold text-rose-700"
              }
            >
              {(current.netMargin * 100).toFixed(1)}%
            </span>{" "}
            {current.netMargin >= 0.15 ? (
              <span className="inline-flex items-center gap-1 text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />健康
              </span>
            ) : current.netMargin >= 0 ? (
              <span className="inline-flex items-center gap-1 text-amber-700">
                <AlertTriangle className="h-3.5 w-3.5" />微利
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-rose-700">
                <XCircle className="h-3.5 w-3.5" />虧錢
              </span>
            )}
          </div>
        </div>
      )}

      {discount > 0 && (
        <div>
          <div className="mb-1 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
            <BarChart3 className="h-3 w-3" />同團型 × 各人數合作淨利率
          </div>
          <div className="overflow-x-auto rounded border border-slate-200 bg-white">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-2 py-1 text-center font-medium">人數</th>
                  <th className="px-2 py-1 text-right font-medium">原售價</th>
                  <th className="px-2 py-1 text-right font-medium">合作價</th>
                  <th className="px-2 py-1 text-right font-medium">淨利率</th>
                  <th className="px-2 py-1 text-center font-medium w-8"></th>
                </tr>
              </thead>
              <tbody>
                {scenarios.map(s => {
                  const isCurrent = s.pax === currentPax;
                  if (!s.available) {
                    return (
                      <tr key={s.pax} className={isCurrent ? "bg-[#74a2b4]/10 font-semibold" : ""}>
                        <td className="px-2 py-1 text-center">{s.pax}</td>
                        <td colSpan={4} className="px-2 py-1 text-center text-muted-foreground">—</td>
                      </tr>
                    );
                  }
                  const cls =
                    s.netMargin >= 0.15
                      ? "text-emerald-700"
                      : s.netMargin >= 0
                      ? "text-amber-700"
                      : "text-rose-700";
                  const LblIcon = s.netMargin >= 0.15 ? CheckCircle2 : s.netMargin >= 0 ? AlertTriangle : XCircle;
                  return (
                    <tr key={s.pax} className={isCurrent ? "bg-[#74a2b4]/10 font-semibold" : "border-t border-slate-100"}>
                      <td className="px-2 py-1 text-center">{s.pax}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{fmt(s.suggested)}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{fmt(s.partnerSell)}</td>
                      <td className={`px-2 py-1 text-right font-semibold tabular-nums ${cls}`}>
                        {(s.netMargin * 100).toFixed(1)}%
                      </td>
                      <td className="px-2 py-1 text-center"><LblIcon className={`mx-auto h-3.5 w-3.5 ${cls}`} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ================================================================
// Category icon: 報價類別 (e.g. "🛥 Island Tour" / "Island Tour") → lucide icon.
// stripLeadingEmoji 把 DB 既有的開頭 emoji 去掉, 純文字顯示.
// CategoryLabel 把 icon + 文字一起 render.
// ================================================================
const CATEGORY_ICONS: Record<string, LucideIcon> = {
  "機票":          Plane,
  "包車":          Truck,
  "Island Tour":   Sailboat,
  "陸地活動":      Trees,
  "潛水":          Waves,
  "遊艇":          Ship,
  "雜費":          Coins,
  "交通":          Bus,
  "餐食":          UtensilsCrossed,
  "Add-on":        Sparkles,
  "PIG Island":    PiggyBank,
  "假期/跨年加價": Calendar,
};

// 關鍵字啟發式 — 新類別自動對應到合適 lucide. 越靠前優先級越高.
const KEYWORD_RULES: ReadonlyArray<readonly [RegExp, LucideIcon]> = [
  [/(住宿|飯店|hotel|stay|床|房型)/i,                   HotelIcon],
  [/(機票|航班|班機|航空|flight|✈)/i,                   Plane],
  [/(包車|租車|私車|charter)/i,                          Truck],
  [/(交通|接駁|拼車|巴士|公車|bus|transfer|shuttle)/i,   Bus],
  [/(船|出海|island|sail|快艇|boat)/i,                   Sailboat],
  [/(陸地|inland|登山|健行|爬山|hike|trek|land)/i,       Trees],
  [/(潛水|scuba|dive|snorkel|浮潛|跳水)/i,               Waves],
  [/(遊艇|yacht)/i,                                       Ship],
  [/(餐|食|meal|dining|food|breakfast|lunch|dinner|早餐|午餐|晚餐)/i, UtensilsCrossed],
  [/(蛋糕|甜點|cake|dessert)/i,                          Cake],
  [/(酒|wine|cocktail)/i,                                Wine],
  [/(雜費|手續|fee|charge|稅|tax|押金|證)/i,             Coins],
  [/(豬|pig)/i,                                          PiggyBank],
  [/(假期|跨年|holiday|christmas|new ?year|聖誕|過年)/i, Calendar],
  [/(按摩|spa|massage|推拿)/i,                           Sparkles],
  [/(禮物|gift|present|伴手禮)/i,                        Gift],
  [/(攝影|相片|photo|相機|拍照)/i,                       Camera],
  [/(門票|入場|ticket|park|景點)/i,                      Ticket],
  [/(音樂|音響|演出|表演|music|show|concert)/i,          Music],
  [/(蜜月|honeymoon|求婚|propose|love)/i,                Heart],
];

function stripLeadingEmoji(s: string): string {
  return s.replace(/^[\p{Extended_Pictographic}\p{Emoji_Presentation}]+\s*/u, "").trim();
}

export function getCategoryIcon(cat: string): LucideIcon {
  const clean = stripLeadingEmoji(cat);
  if (CATEGORY_ICONS[clean]) return CATEGORY_ICONS[clean];
  for (const [pattern, icon] of KEYWORD_RULES) {
    if (pattern.test(clean)) return icon;
  }
  return Tag;
}

export function CategoryLabel({ cat, className }: { cat: string; className?: string }) {
  const Icon = getCategoryIcon(cat);
  return (
    <span className={`inline-flex items-center gap-1.5 ${className ?? ""}`}>
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      {stripLeadingEmoji(cat)}
    </span>
  );
}
