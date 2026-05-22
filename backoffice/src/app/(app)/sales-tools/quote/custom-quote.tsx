"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { ChevronDown, Copy, Trash2, AlertTriangle, ImageDown } from "lucide-react";
import {
  getCustomQuote, isPeak, getEffectivePrice, getTG, calcCost,
  calcPartnerScenariosForCustom, SEASON_MARGIN, DEFAULTS, opexPerPaxTWD,
  type CostItem, type TgType,
} from "@/lib/quote-data";
import {
  PAX_OPTIONS, MONTHS, ExportDialog, AdminBreakdown, PartnerDiscount,
  usePartnerDiscount, useHotelAccommodationItems, useQuoteItems, useTourTypePricing,
  NumberInput, CategoryLabel,
} from "./_shared";

export function CustomQuote({ admin }: { admin: boolean }) {
  const [pax, setPax] = useState(4);
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [tgType, setTgType] = useState<TgType>("PV");
  const [tgDays, setTgDays] = useState(0);
  // 預設 check-in 為「所選月份的 1 號」(從 useState lazy init 取最初 month)
  const [checkInDate, setCheckInDate] = useState(() => {
    const m = new Date().getMonth() + 1;
    const y = new Date().getFullYear();
    return `${y}-${String(m).padStart(2, "0")}-01`;
  });
  const [items, setItems] = useState<Record<string, number>>({});
  const [presetName, setPresetName] = useState<string>("");
  const [openCats, setOpenCats] = useState<Record<string, boolean>>({});
  const [exportOpen, setExportOpen] = useState(false);
  const [exportText, setExportText] = useState("");
  // 最終報價金額 (客服手動填; null = 沒填 → 用建議售價匯出).
  // finalPrice 是「使用者輸入的數字」, 幣別由 finalPriceCurrency 決定;
  // finalPriceTWD 是統一換算後的 TWD 等值, 用來算毛利/最低能報比對.
  const [finalPrice, setFinalPrice] = useState<number | null>(null);
  const [finalPriceCurrency, setFinalPriceCurrency] = useState<"TWD" | "PHP">("TWD");
  const finalPriceTWD = finalPrice == null
    ? null
    : finalPriceCurrency === "PHP" ? finalPrice * DEFAULTS.rate : finalPrice;
  // 統一 TWD → PHP 轉換 (顯示用)
  const toPhp = (twd: number) => Math.round(twd / DEFAULTS.rate);
  const [partnerDiscount, setPartnerDiscount] = usePartnerDiscount();

  // 動態住宿項目 (從 hotel_room_types 主檔生, 含 Cloudbeds 即時價).
  // qty=0 用 fallback × contract_discount 顯示, qty>0 才打 Cloudbeds.
  const { items: hotelItems, loading: pricesLoading, hasFallback } = useHotelAccommodationItems({
    checkInDate,
    activeQtyMap: items,
  });

  // DB 報價項目 (admin 在 /masters/service-items 維護, quote_visible=true 才會出現)
  const { items: dbItems } = useQuoteItems();
  const { tourTypes, getPresetItems, getSellPrice } = useTourTypePricing();

  // 合併: 報價項目 (admin 在 service_items 維護) + 住宿 (hotel_room_types).
  // 兩者 id 系統不同 (service_items.code vs hotel UUID / legacy_item_id), 不會衝突.
  const allItems = useMemo<CostItem[]>(() => [...dbItems, ...hotelItems], [dbItems, hotelItems]);

  // 套餐自身的成本/牌價快照 (固定不變, 不受 user 改 items/tgDays 影響).
  // 用 calcCost 算「套餐原本的成本」, 跟用 user 編輯後 items 算的 result.cost 是兩件事.
  const presetSnapshot = useMemo(() => {
    if (!presetName) return null;
    const tour = tourTypes?.find(t => t.id === presetName);
    if (!tour) return null;
    const sell = getSellPrice(presetName, pax, month);
    if (!sell) return null;
    const priceTWD = sell.currency === "PHP" ? sell.price * DEFAULTS.rate : sell.price;
    if (priceTWD <= 0) return null;
    const items0 = getPresetItems(presetName);
    const tgDays0 = tour.duration_days ?? 0;
    const cost0 = calcCost(items0, pax, tgType, tgDays0, DEFAULTS.rate, allItems);
    const opexPP = opexPerPaxTWD(DEFAULTS.monthlyOpexTWD, DEFAULTS.monthlyPax);
    return {
      priceTWD: Math.round(priceTWD),
      costTWD: cost0.totalTWD,
      opexPP,
      grossMargin: priceTWD > 0 ? (priceTWD - cost0.totalTWD) / priceTWD : 0,
      netMargin: priceTWD > 0 ? (priceTWD - cost0.totalTWD - opexPP) / priceTWD : 0,
    };
  }, [presetName, tourTypes, getPresetItems, getSellPrice, pax, month, tgType, allItems]);

  // 目標毛利率 = 套餐原毛利 + 1% (緩衝). 自訂後維持差不多毛利, 不用季節預設 40/45%.
  const presetTargetMargin = useMemo(() => {
    if (!presetSnapshot) return null;
    return Math.max(0, Math.min(0.95, presetSnapshot.grossMargin + 0.01));
  }, [presetSnapshot]);

  const result = useMemo(
    () => getCustomQuote({ items, pax, tgType, tgDays, month, catalog: allItems, targetMarginOverride: presetTargetMargin }),
    [items, pax, tgType, tgDays, month, allItems, presetTargetMargin],
  );

  const hasAnyItem = useMemo(
    () => Object.values(items).some(q => q > 0) || tgDays > 0,
    [items, tgDays],
  );

  // 套餐選單顯示文字 (避免 SelectTrigger 預設顯示 value=UUID)
  function formatTourLabel(t: { code: string; name: string; duration_days: number | null; duration_nights: number | null }) {
    const dur = t.duration_days != null && t.duration_nights != null
      ? `${t.duration_days}D${t.duration_nights}N`
      : t.duration_days != null ? `${t.duration_days}D` : "";
    return `${t.code}${dur ? ` (${dur})` : ""} · ${t.name}`;
  }
  const selectedTour = tourTypes?.find(t => t.id === presetName) ?? null;
  const tourTriggerLabel = selectedTour
    ? formatTourLabel(selectedTour)
    : <span className="text-muted-foreground">選擇套餐基底</span>;

  const partnerScenarios = useMemo(
    () => (admin && hasAnyItem ? calcPartnerScenariosForCustom({ items, tgType, tgDays, month, discount: partnerDiscount, catalog: allItems, targetMarginOverride: presetTargetMargin }) : []),
    [admin, hasAnyItem, items, tgType, tgDays, month, partnerDiscount, allItems, presetTargetMargin],
  );

  // 按類別分組
  const grouped = useMemo(() => {
    const g: Record<string, CostItem[]> = {};
    allItems.forEach(it => {
      if (!g[it.cat]) g[it.cat] = [];
      g[it.cat].push(it);
    });
    return g;
  }, [allItems]);

  // 標記「剛載入套餐」, 等 allItems ready 後 useEffect 會自動展開類別
  const [pendingExpandPreset, setPendingExpandPreset] = useState(false);

  function loadPreset(tourId: string | null) {
    setPresetName(tourId ?? "");
    if (!tourId) {
      setPendingExpandPreset(false);
      return;
    }
    const tour = tourTypes?.find(t => t.id === tourId);
    if (!tour) return;
    // 直接帶入全部 preset items (對不到 allItems 的會在 UI silent 跳過, calcCost 也會 silent 跳過)
    const presetItems = getPresetItems(tourId);
    setItems(presetItems);
    setTgDays(tour.duration_days ?? 0);
    setPendingExpandPreset(true);
  }

  // 套餐載入後, 等 allItems ready 再展開有對應項目的類別
  useEffect(() => {
    if (!pendingExpandPreset || allItems.length === 0) return;
    const cats: Record<string, boolean> = {};
    for (const [code, qty] of Object.entries(items)) {
      if (!qty) continue;
      const it = allItems.find(x => x.id === code);
      if (it) cats[it.cat] = true;
    }
    if (Object.keys(cats).length > 0) {
      setOpenCats(prev => ({ ...prev, ...cats }));
    }
    setPendingExpandPreset(false);
  }, [pendingExpandPreset, allItems, items]);

  function setQty(id: string, qty: number) {
    setItems(prev => ({ ...prev, [id]: Math.max(0, qty) }));
  }

  function clearAll() {
    if (!confirm("清空所有選擇？")) return;
    setItems({});
    setTgDays(0);
    setPresetName("");
    setOpenCats({});
  }

  function toggleCat(cat: string) {
    setOpenCats(prev => ({ ...prev, [cat]: !prev[cat] }));
  }

  function categoryActiveCount(catItems: CostItem[]) {
    return catItems.filter(it => (items[it.id] || 0) > 0).length;
  }

  function handleCopy() {
    if (!hasAnyItem) return;
    const today = new Date();
    const fmt = (d: Date) => d.toLocaleDateString("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit" });
    const expireAt = new Date(today.getTime() + 7 * 86400000);
    const presetLabel = selectedTour ? `${selectedTour.code} · ${selectedTour.name}` : null;
    const lines: string[] = [];

    lines.push("✦ EL NIDO 客製報價 ✦");
    lines.push("──────────────────────────────");
    lines.push(`報價日期　${fmt(today)}`);
    lines.push(`有效期限　${fmt(expireAt)}（7 天）`);
    if (presetLabel) lines.push(`套餐基底　${presetLabel}`);
    lines.push(`團體規模　${pax} 人 / ${tgDays} 天 / ${month} 月`);
    lines.push("");
    lines.push("【行程內容】");
    lines.push("");

    // 把所有住宿類別合併成一個 section, 跳過交通類別 (客戶看的不需要)
    const isHotelCat = (c: string) => c.includes("住宿");
    const isSkipCat = (c: string) => c.includes("交通") || c.includes("包車");

    Object.entries(grouped).forEach(([cat, catItems]) => {
      if (isHotelCat(cat) || isSkipCat(cat)) return;
      const active = catItems.filter(it => (items[it.id] || 0) > 0);
      if (active.length === 0) return;
      lines.push(cat);
      active.forEach(it => {
        const q = items[it.id];
        const noteSuf = it.note ? it.note : "";
        const qStr = it.type === "check" ? "" : ` × ${q}${noteSuf}`;
        lines.push(`  ・ ${it.name}${qStr}`);
      });
      lines.push("");
    });

    // 合併住宿: 一個「住宿」標題, 子項標 飯店 · 房型 × 晚數
    const hotelLines: string[] = [];
    Object.entries(grouped).forEach(([cat, catItems]) => {
      if (!isHotelCat(cat)) return;
      const active = catItems.filter(it => (items[it.id] || 0) > 0);
      if (active.length === 0) return;
      // 從 cat 字串取出飯店名 "住宿（XXX）"
      const m = cat.match(/[（(]([^）)]+)[）)]/);
      const hotelName = m ? m[1] : cat;
      active.forEach(it => {
        const q = items[it.id];
        const noteSuf = it.note ? it.note : "晚";
        const qStr = it.type === "check" ? "" : ` × ${q}${noteSuf}`;
        hotelLines.push(`  ・ ${hotelName} · ${it.name}${qStr}`);
      });
    });
    if (hotelLines.length > 0) {
      lines.push("住宿");
      lines.push(...hotelLines);
      lines.push("");
    }

    lines.push("【團費包含】");
    lines.push("  ・ 專業中英嚮導");
    lines.push("  ・ 出海行程費用");
    lines.push("  ・ 陸地行程費用");
    lines.push("  ・ 每日早/午餐/部分晚餐");
    lines.push("  ・ 愛妮島交通接駁");
    lines.push("  ・ 愛妮島出海證/瀉湖稅");
    lines.push("  ・ 救生衣.面鏡.膠鞋.出海毛巾");
    lines.push("");
    lines.push("【團費不包含】");
    lines.push("  ・ 來回機票");
    lines.push("  ・ 餐食自理部分");
    lines.push("  ・ 當地導遊/船家小費");
    lines.push("  ・ 蛙鞋租借");
    lines.push("");
    lines.push("──────────────────────────────");
    const exportPrice = finalPriceTWD != null && finalPriceTWD > 0 ? finalPriceTWD : result.suggested;
    const deposit = Math.round(exportPrice * pax * 0.5);
    lines.push(`每人報價　NT$ ${Math.round(exportPrice).toLocaleString()}　/　₱ ${toPhp(exportPrice).toLocaleString()}`);
    lines.push(`整團報價　NT$ ${Math.round(exportPrice * pax).toLocaleString()}　/　₱ ${toPhp(exportPrice * pax).toLocaleString()}`);
    lines.push(`訂　　金　NT$ ${deposit.toLocaleString()}（整團 50%）`);
    lines.push("──────────────────────────────");

    setExportText(lines.join("\n"));
    setExportOpen(true);
  }

  // 開新分頁預覽 PNG 報價單 (照 /api/invoice 的做法 — 後端回完整 HTML page 含下載按鈕).
  function openPngPreview(lang: "zh" | "en") {
    if (!hasAnyItem) return;
    const customer = (typeof window !== "undefined" ? window.prompt(lang === "en" ? "Customer Name (To:)" : "客戶姓名 (To:)", "") : "") ?? "";
    if (customer === null) return; // 按取消就不開
    const exportPrice = finalPriceTWD != null && finalPriceTWD > 0 ? finalPriceTWD : result.suggested;
    const perPax = Math.round(exportPrice);
    const totalTWD = Math.round(exportPrice * pax);
    const start = checkInDate || new Date().toISOString().slice(0, 10);
    const endDate = new Date(new Date(start).getTime() + Math.max(0, tgDays - 1) * 86400000);
    const end = endDate.toISOString().slice(0, 10);
    const itemName = selectedTour
      ? `${selectedTour.code} · ${selectedTour.name}`
      : (lang === "en" ? "El Nido Custom Tour" : "El Nido 客製行程");
    const params = new URLSearchParams({
      lang,
      total: String(totalTWD),
      customer: customer.trim(),
      travel_start: start,
      travel_end: end,
      item_name: itemName,
      item_price: String(perPax),
      item_qty: String(pax),
      item_amount: String(totalTWD),
    });
    window.open(`/api/quotation-png?${params.toString()}`, "_blank");
  }

  return (
    <div className="space-y-3">
      {/* 套餐基底 + 清空 */}
      <Card size="sm">
        <CardContent className="flex flex-wrap items-center gap-2 py-3">
          <span className="text-xs font-medium text-muted-foreground">從套餐載入：</span>
          <Select value={presetName} onValueChange={loadPreset}>
            <SelectTrigger className="h-8 w-56 text-xs">
              <span className="truncate">{tourTriggerLabel}</span>
            </SelectTrigger>
            <SelectContent>
              {(tourTypes ?? []).map((t) => (
                <SelectItem key={t.id} value={t.id} className="text-xs">
                  {formatTourLabel(t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-[11px] text-muted-foreground">→ 載入後可加減項目、換房、改天數</span>
          <Button
            variant="outline"
            size="sm"
            onClick={clearAll}
            disabled={!hasAnyItem}
            className="ml-auto h-8 text-xs"
          >
            <Trash2 className="mr-1 h-3.5 w-3.5" />
            清空
          </Button>
        </CardContent>
      </Card>

      {/* 基本參數 */}
      <Card size="sm">
        <CardHeader>
          <CardTitle className="text-xs text-muted-foreground">基本參數</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-14 shrink-0 text-[11px] font-medium text-muted-foreground">人數</span>
            <div className="flex flex-wrap gap-1">
              {PAX_OPTIONS.map(p => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPax(p)}
                  className={`min-w-[42px] rounded-md border px-2.5 py-1 text-xs transition-colors ${
                    pax === p
                      ? "border-[#74a2b4] bg-[#74a2b4] font-semibold text-white"
                      : "border-border bg-card hover:border-[#74a2b4]"
                  }`}
                >
                  {p} 人{p === 7 ? "+" : ""}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-14 shrink-0 text-[11px] font-medium text-muted-foreground">月份</span>
            <div className="flex flex-wrap gap-1">
              {MONTHS.map(m => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMonth(m);
                    // 月份變了, check-in 跟著跳到該月 1 號 (Cloudbeds 查價基準)
                    const y = new Date().getFullYear();
                    setCheckInDate(`${y}-${String(m).padStart(2, "0")}-01`);
                  }}
                  className={`min-w-[40px] rounded-md border px-1.5 py-1 text-xs transition-colors ${
                    month === m
                      ? "border-[#74a2b4] bg-[#74a2b4] font-semibold text-white"
                      : `border-border bg-card hover:border-[#74a2b4] ${isPeak(m) ? "font-semibold" : ""}`
                  }`}
                >
                  {m}月
                </button>
              ))}
            </div>
            {isPeak(month) ? (
              <Badge className="bg-amber-100 text-[10px] text-amber-800 hover:bg-amber-100">
                旺季 · 目標毛利 {Math.round(SEASON_MARGIN.peak * 100)}%
              </Badge>
            ) : (
              <Badge className="bg-emerald-100 text-[10px] text-emerald-800 hover:bg-emerald-100">
                淡季 · 目標毛利 {Math.round(SEASON_MARGIN.low * 100)}%
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-14 shrink-0 text-[11px] font-medium text-muted-foreground">查價日</span>
            <Input
              type="date"
              value={checkInDate}
              onChange={(e) => setCheckInDate(e.target.value)}
              className="h-8 w-36 text-xs"
            />
            <span className="text-[10px] text-muted-foreground">
              用這天查 Cloudbeds 房價 (預設該月 1 號)
            </span>
            {pricesLoading && (
              <Badge className="bg-sky-100 text-[10px] text-sky-800 hover:bg-sky-100">
                查價中...
              </Badge>
            )}
            {!pricesLoading && hasFallback && (
              <Badge className="bg-amber-100 text-[10px] text-amber-800 hover:bg-amber-100" title="部分住宿 Cloudbeds 抓不到, 用 fallback 價">
                ⚠ 部分用 fallback
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-14 shrink-0 text-[11px] font-medium text-muted-foreground">導遊</span>
            <Select value={tgType} onValueChange={v => setTgType(v as TgType)}>
              <SelectTrigger className="h-8 w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="PV" className="text-xs">私導 PV（依人數階梯）</SelectItem>
                <SelectItem value="Group" className="text-xs">拼團 (₱300/天)</SelectItem>
                <SelectItem value="Group6" className="text-xs">拼團 6+ (₱500/天)</SelectItem>
                <SelectItem value="None" className="text-xs">無</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-[11px] text-muted-foreground">天數</span>
            <NumberInput
              value={tgDays}
              min={0}
              max={14}
              onChange={setTgDays}
              className="h-8 w-16 text-xs"
            />
            {admin && tgDays > 0 && tgType !== "None" && (
              <span className="text-[10px] text-muted-foreground">
                = ₱{getTG(tgType, pax)}/天 × {tgDays}天 = ₱{(getTG(tgType, pax) * tgDays).toLocaleString()}
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 項目清單（按類別折疊，桌機雙欄） */}
      <Card size="sm">
        <CardHeader>
          <CardTitle className="text-xs text-muted-foreground">
            項目清單（換房、加減項目、改晚數）
          </CardTitle>
        </CardHeader>
        <CardContent>
          {(() => {
            const entries = Object.entries(grouped);
            const accomEntries = entries.filter(([cat]) => cat.startsWith("住宿"));
            const otherEntries = entries.filter(([cat]) => !cat.startsWith("住宿"));
            const renderCard = ([cat, catItems]: [string, CostItem[]]) => {
              const open = openCats[cat] ?? false;
              const activeCount = categoryActiveCount(catItems);
              return (
                <div key={cat} className="overflow-hidden rounded-md border border-border self-start">
                  <button
                    type="button"
                    onClick={() => toggleCat(cat)}
                    className="flex w-full items-center justify-between bg-muted/50 px-3 py-2 text-left hover:bg-muted"
                  >
                    <span className="text-xs font-semibold">
                      <CategoryLabel cat={cat} />
                      {activeCount > 0 && (
                        <span className="ml-1.5 rounded bg-[#74a2b4] px-1.5 py-0.5 text-[10px] font-bold text-white">
                          {activeCount}
                        </span>
                      )}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-muted-foreground transition-transform ${
                        open ? "" : "-rotate-90"
                      }`}
                    />
                  </button>
                  {open && (
                    <div className="divide-y divide-border">
                      {catItems.map(it => {
                        const q = items[it.id] || 0;
                        const active = q > 0;
                        const sym = it.ccy === "TWD" ? "NT$" : "₱";
                        const acc = it._accommodation;
                        const eff = getEffectivePrice(it);
                        const lt = q * eff;
                        return (
                          <div
                            key={it.id}
                            className={`flex items-center gap-2 px-2.5 py-1.5 text-xs ${
                              active ? "bg-cyan-50/50" : ""
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1">
                                <span
                                  className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold ${
                                    it.ccy === "TWD"
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-sky-100 text-sky-800"
                                  }`}
                                >
                                  {it.ccy}
                                </span>
                                <span className="truncate">{it.name}</span>
                                {it.note && (
                                  <span className="shrink-0 text-[10px] text-muted-foreground">
                                    /{it.note}
                                  </span>
                                )}
                                {acc && (acc.source === "cloudbeds_api" || acc.source === "cloudbeds_cache") && (
                                  <span
                                    className="shrink-0 rounded bg-emerald-100 px-1 py-0.5 text-[9px] font-semibold text-emerald-800"
                                    title={`Cloudbeds 即時價 (${acc.source === "cloudbeds_cache" ? "cache" : "live"})`}
                                  >
                                    CB
                                  </span>
                                )}
                                {acc && acc.source === "fallback" && (
                                  <span
                                    className="shrink-0 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-semibold text-amber-800"
                                    title={acc.warning || "選了之後才會打 Cloudbeds, 此為 fallback 預設價"}
                                  >
                                    fallback
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[10px] text-muted-foreground">
                                {acc ? (
                                  acc.contractDiscount < 1 ? (
                                    <>
                                      <span className="line-through opacity-60">{sym}{Math.round(acc.rawRatePerPax).toLocaleString()}</span>
                                      <span className="ml-1 rounded bg-cyan-100 px-1 py-0.5 font-semibold text-cyan-800">
                                        {Math.round(acc.contractDiscount * 100)}折 → {sym}{Math.round(eff).toLocaleString()}
                                      </span>
                                    </>
                                  ) : (
                                    <>{sym}{Math.round(eff).toLocaleString()}</>
                                  )
                                ) : (
                                  <>
                                    {sym}{it.price.toLocaleString()}
                                    {it.contractDiscount != null && it.contractDiscount < 1 && (
                                      <span className="ml-1 rounded bg-emerald-100 px-1 py-0.5 font-semibold text-emerald-800">
                                        {Math.round(it.contractDiscount * 100)}折 → {sym}{Math.round(eff).toLocaleString()}
                                      </span>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                            <NumberInput
                              min={0}
                              max={it.type === "check" ? 1 : undefined}
                              value={q}
                              onChange={(n) => setQty(it.id, n)}
                              className="h-7 w-14 shrink-0 text-right text-xs"
                            />
                            <div
                              className={`w-16 shrink-0 text-right text-xs font-medium ${active ? "" : "text-muted-foreground/40"}`}
                            >
                              {sym}{Math.round(lt).toLocaleString()}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            };
            return (
              <div className="grid gap-1.5 md:grid-cols-2">
                <div className="grid auto-rows-min grid-cols-1 gap-1.5">{otherEntries.map(renderCard)}</div>
                <div className="grid auto-rows-min grid-cols-1 gap-1.5">{accomEntries.map(renderCard)}</div>
              </div>
            );
          })()}
        </CardContent>
      </Card>

      {/* 結果 */}
      {!hasAnyItem ? (
        <Card className="border-dashed">
          <CardContent className="py-6 text-center text-sm text-muted-foreground">
            選一個套餐基底開始，或直接展開類別自由勾選。
          </CardContent>
        </Card>
      ) : (
        <>
          {presetSnapshot && (
            <Card className="border-2 border-emerald-300 bg-gradient-to-br from-emerald-50 to-emerald-100">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    套餐原牌價（每人）
                  </div>
                  <div className="text-2xl font-extrabold tracking-tight text-emerald-800">
                    NT$ {presetSnapshot.priceTWD.toLocaleString()}
                  </div>
                  <div className="text-xs text-emerald-700">≈ ₱ {toPhp(presetSnapshot.priceTWD).toLocaleString()}</div>
                </div>
                <div className="text-xs leading-relaxed text-emerald-900">
                  <div>以此價成交：</div>
                  <div>
                    毛利率（不含攤分） <span className="font-bold">{(presetSnapshot.grossMargin * 100).toFixed(1)}%</span>
                  </div>
                  <div>
                    淨利率（含攤分） <span className="font-bold">{(presetSnapshot.netMargin * 100).toFixed(1)}%</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            <Card className="border-2 border-[#74a2b4] bg-gradient-to-br from-cyan-50 to-cyan-100">
              <CardContent className="py-4 text-center">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  建議售價（每人）
                </div>
                <div className="my-1 text-4xl font-extrabold tracking-tight text-[#0e7490]">
                  NT$ {result.suggested.toLocaleString()}
                </div>
                <div className="text-xs text-[#0e7490]/80">≈ ₱ {toPhp(result.suggested).toLocaleString()}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  整團 NT$ {(result.suggested * pax).toLocaleString()} · {pax} 人 ·{" "}
                  {presetTargetMargin != null
                    ? `對齊套餐 ${Math.round(result.targetMargin * 100)}% 目標毛利`
                    : `${result.peak ? "旺季" : "淡季"} ${Math.round(result.targetMargin * 100)}% 目標毛利`}
                </div>
              </CardContent>
            </Card>

            <Card className="border-2 border-amber-300 bg-gradient-to-br from-amber-50 to-amber-100">
              <CardContent className="py-4 text-center">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  最低能報（每人）
                </div>
                <div className="my-1 text-4xl font-extrabold tracking-tight text-amber-700">
                  NT$ {result.minPrice.toLocaleString()}
                </div>
                <div className="text-xs text-amber-700/80">≈ ₱ {toPhp(result.minPrice).toLocaleString()}</div>
                <div className="mt-0.5 flex items-center justify-center gap-1 text-xs text-amber-800">
                  <AlertTriangle className="h-3 w-3" />
                  低於此會虧錢，請先請示主管
                </div>
              </CardContent>
            </Card>
          </div>

          {/* 客服手動填的最終報價金額 (複製報價單時用這個, 沒填就 fallback 用建議售價) */}
          <Card className="border-2 border-[#6b46c1] bg-gradient-to-br from-violet-50 to-purple-50">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex items-center gap-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    最終報價金額（每人）
                  </div>
                  <div className="text-[10px] text-muted-foreground">給客戶看的最後價；空白就用建議售價</div>
                </div>
                <div className="flex items-center gap-1.5">
                  {/* 幣別切換: TWD / PHP */}
                  <div className="flex overflow-hidden rounded-md border border-[#6b46c1]/40 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        if (finalPriceCurrency === "PHP" && finalPrice != null) {
                          // PHP → TWD: 把目前 PHP 值換算成 TWD
                          setFinalPrice(Math.round(finalPrice * DEFAULTS.rate));
                        }
                        setFinalPriceCurrency("TWD");
                      }}
                      className={`px-2 py-1 ${finalPriceCurrency === "TWD" ? "bg-[#6b46c1] text-white" : "bg-white text-[#6b46c1]"}`}
                    >NT$</button>
                    <button
                      type="button"
                      onClick={() => {
                        if (finalPriceCurrency === "TWD" && finalPrice != null) {
                          // TWD → PHP: 把目前 TWD 值換算成 PHP
                          setFinalPrice(Math.round(finalPrice / DEFAULTS.rate));
                        }
                        setFinalPriceCurrency("PHP");
                      }}
                      className={`px-2 py-1 ${finalPriceCurrency === "PHP" ? "bg-[#6b46c1] text-white" : "bg-white text-[#6b46c1]"}`}
                    >₱</button>
                  </div>
                  <NumberInput
                    min={0}
                    value={finalPrice ?? 0}
                    onChange={(n) => setFinalPrice(n > 0 ? n : null)}
                    className="h-9 w-28 text-right text-lg font-bold"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setFinalPrice(finalPriceCurrency === "PHP" ? toPhp(result.suggested) : result.suggested)}
                    className="h-8 px-2 text-[10px]"
                  >
                    用建議價
                  </Button>
                  {finalPrice != null && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setFinalPrice(null)}
                      className="h-8 px-2 text-[10px] text-muted-foreground"
                    >
                      清空
                    </Button>
                  )}
                </div>
              </div>
              {finalPriceTWD != null && finalPriceTWD > 0 && (
                <div className="text-xs leading-relaxed text-[#5b21b6]">
                  <div>
                    每人 NT$ {Math.round(finalPriceTWD).toLocaleString()} / ₱ {toPhp(finalPriceTWD).toLocaleString()}
                  </div>
                  <div>
                    整團 NT$ {Math.round(finalPriceTWD * pax).toLocaleString()} / ₱ {toPhp(finalPriceTWD * pax).toLocaleString()}
                  </div>
                  <div>
                    此價毛利率 <span className="font-bold">{(((finalPriceTWD - result.cost.totalTWD) / finalPriceTWD) * 100).toFixed(1)}%</span>
                    {" · "}
                    淨利率 <span className="font-bold">{(((finalPriceTWD - result.cost.totalTWD - result.opexPP) / finalPriceTWD) * 100).toFixed(1)}%</span>
                  </div>
                  {finalPriceTWD < result.minPrice && (
                    <div className="text-red-600 font-semibold flex items-center gap-1 mt-0.5">
                      <AlertTriangle className="h-3 w-3" />
                      低於最低能報 NT$ {result.minPrice.toLocaleString()}, 會虧錢!
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {admin && (
            <>
              <PartnerDiscount
                discount={partnerDiscount}
                onChange={setPartnerDiscount}
                scenarios={partnerScenarios}
                currentPax={pax}
              />
              <AdminBreakdown
                cost={result.cost}
                opexPP={result.opexPP}
                grossMargin={result.grossMargin}
                netMargin={result.netMargin}
                pax={pax}
                tgInfo={
                  tgDays > 0 && tgType !== "None"
                    ? { tgType, days: tgDays, perDayPhp: getTG(tgType, pax) }
                    : undefined
                }
              />
            </>
          )}

          <div className="flex justify-end gap-2">
            <Button onClick={() => openPngPreview("zh")} variant="outline">
              <ImageDown className="mr-1.5 h-4 w-4" />
              PNG (中文)
            </Button>
            <Button onClick={() => openPngPreview("en")} variant="outline">
              <ImageDown className="mr-1.5 h-4 w-4" />
              PNG (English)
            </Button>
            <Button onClick={handleCopy} className="bg-[#74a2b4] hover:bg-[#5e8a9c]">
              <Copy className="mr-1.5 h-4 w-4" />
              複製報價單給客人
            </Button>
          </div>
        </>
      )}

      <ExportDialog open={exportOpen} onOpenChange={setExportOpen} text={exportText} />
    </div>
  );
}
