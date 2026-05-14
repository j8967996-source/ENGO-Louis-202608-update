"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { ChevronDown, Copy, Trash2, AlertTriangle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  TOURS, DEFAULT_ITEMS, getCustomQuote, isPeak, getEffectivePrice, getTG,
  calcPartnerScenariosForCustom,
  type CostItem, type TgType,
} from "@/lib/quote-data";
import {
  PAX_OPTIONS, MONTHS, ExportDialog, AdminBreakdown, PartnerDiscount,
  usePartnerDiscount, useHotelAccommodationItems, NumberInput,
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
  const [partnerDiscount, setPartnerDiscount] = usePartnerDiscount();

  // 動態住宿項目 (從 hotel_room_types 主檔生, 含 Cloudbeds 即時價).
  // qty=0 用 fallback × contract_discount 顯示, qty>0 才打 Cloudbeds.
  const { items: hotelItems, loading: pricesLoading, hasFallback } = useHotelAccommodationItems({
    checkInDate,
    activeQtyMap: items,
  });

  // tour_types code → default_hotel_room_type_id, 載入套餐時自動帶住宿用
  const [defaultHotelByCode, setDefaultHotelByCode] = useState<Record<string, string>>({});
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    supabase
      .from("tour_types")
      .select("code, default_hotel_room_type_id")
      .not("default_hotel_room_type_id", "is", null)
      .then(({ data }) => {
        if (cancelled || !data) return;
        const map: Record<string, string> = {};
        for (const row of data) {
          if (row.code && row.default_hotel_room_type_id) {
            map[row.code] = row.default_hotel_room_type_id;
          }
        }
        setDefaultHotelByCode(map);
      });
    return () => { cancelled = true; };
  }, []);

  // 合併 DEFAULT_ITEMS (機票/包車/島嶼遊/陸地活動/餐食/...) + 動態住宿
  const allItems = useMemo<CostItem[]>(() => [...DEFAULT_ITEMS, ...hotelItems], [hotelItems]);

  const result = useMemo(
    () => getCustomQuote({ items, pax, tgType, tgDays, month, catalog: allItems }),
    [items, pax, tgType, tgDays, month, allItems],
  );

  const hasAnyItem = useMemo(
    () => Object.values(items).some(q => q > 0) || tgDays > 0,
    [items, tgDays],
  );

  const partnerScenarios = useMemo(
    () => (admin && hasAnyItem ? calcPartnerScenariosForCustom({ items, tgType, tgDays, month, discount: partnerDiscount, catalog: allItems }) : []),
    [admin, hasAnyItem, items, tgType, tgDays, month, partnerDiscount, allItems],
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

  function loadPreset(name: string | null) {
    setPresetName(name ?? "");
    if (!name) return;
    const tour = TOURS[name];
    if (!tour) return;
    // 套餐裡的舊住宿項目 (h_s_twin 等) silent 跳過, 改從 tour_types.default_hotel_room_type_id 帶
    const filtered: Record<string, number> = {};
    for (const [id, qty] of Object.entries(tour.items)) {
      if (allItems.some((it) => it.id === id)) filtered[id] = qty;
    }
    // 自動帶入預設住宿房型 (主檔已設 default_hotel_room_type_id 才帶, 晚數 = days - 1)
    const defaultHotelId = defaultHotelByCode[tour.code];
    if (defaultHotelId && hotelItems.some((it) => it.id === defaultHotelId)) {
      filtered[defaultHotelId] = tour.days - 1;
    }
    setItems(filtered);
    setTgType(tour.tg);
    setTgDays(tour.days);
    // 自動展開有項目的類別
    const cats: Record<string, boolean> = {};
    Object.keys(filtered).forEach(id => {
      const it = allItems.find(x => x.id === id);
      if (it) cats[it.cat] = true;
    });
    setOpenCats(cats);
  }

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
    const lines: string[] = [];
    lines.push("═════════════════════════════");
    lines.push("     El Nido 客製報價");
    lines.push("═════════════════════════════");
    lines.push(`日期：${new Date().toLocaleDateString("zh-TW")}`);
    if (presetName) lines.push(`基底套餐：${presetName}`);
    lines.push(`人數：${pax} 人 · ${tgDays} 天`);
    lines.push(`月份：${month}月（${result.peak ? "旺季" : "淡季"}）`);
    lines.push("");
    lines.push("【行程內容】");

    Object.entries(grouped).forEach(([cat, catItems]) => {
      const active = catItems.filter(it => (items[it.id] || 0) > 0);
      if (active.length === 0) return;
      lines.push(cat);
      active.forEach(it => {
        const q = items[it.id];
        const noteSuf = it.note ? it.note : "";
        const qStr = it.type === "check" ? "" : ` × ${q}${noteSuf}`;
        lines.push(`  ・${it.name}${qStr}`);
      });
    });

    lines.push("");
    lines.push("───────────────────────────");
    lines.push(`每人報價：NT$ ${result.suggested.toLocaleString()}`);
    lines.push(`整團報價：NT$ ${(result.suggested * pax).toLocaleString()}`);
    lines.push("═════════════════════════════");

    setExportText(lines.join("\n"));
    setExportOpen(true);
  }

  return (
    <div className="space-y-3">
      {/* 套餐基底 + 清空 */}
      <Card size="sm">
        <CardContent className="flex flex-wrap items-center gap-2 py-3">
          <span className="text-xs font-medium text-muted-foreground">從套餐載入：</span>
          <Select value={presetName} onValueChange={loadPreset}>
            <SelectTrigger className="h-8 w-44 text-xs">
              <SelectValue placeholder="選擇套餐基底" />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(TOURS).map(([name, t]) => (
                <SelectItem key={name} value={name} className="text-xs">
                  {name} ({t.days}D · {t.route})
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
                旺季 · 目標毛利 50%
              </Badge>
            ) : (
              <Badge className="bg-emerald-100 text-[10px] text-emerald-800 hover:bg-emerald-100">
                淡季 · 目標毛利 45%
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
          <div className="grid gap-1.5 md:grid-cols-2">
            {Object.entries(grouped).map(([cat, catItems]) => {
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
                      {cat}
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
                                  <>
                                    <span className="line-through opacity-60">{sym}{Math.round(acc.rawRatePerPax).toLocaleString()}</span>
                                    <span className="ml-1 rounded bg-cyan-100 px-1 py-0.5 font-semibold text-cyan-800">
                                      {Math.round(acc.contractDiscount * 100)}折 → {sym}{Math.round(eff).toLocaleString()}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    {sym}{it.price.toLocaleString()}
                                    {it.contractDiscount && (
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
            })}
          </div>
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
          <div className="grid gap-3 md:grid-cols-2">
            <Card className="border-2 border-[#74a2b4] bg-gradient-to-br from-cyan-50 to-cyan-100">
              <CardContent className="py-4 text-center">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  建議售價（每人）
                </div>
                <div className="my-1 text-4xl font-extrabold tracking-tight text-[#0e7490]">
                  NT$ {result.suggested.toLocaleString()}
                </div>
                <div className="text-xs text-muted-foreground">
                  整團 NT$ {(result.suggested * pax).toLocaleString()} · {pax} 人 ·{" "}
                  {result.peak ? "旺季 50%" : "淡季 45%"} 目標毛利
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
                <div className="flex items-center justify-center gap-1 text-xs text-amber-800">
                  <AlertTriangle className="h-3 w-3" />
                  低於此會虧錢，請先請示主管
                </div>
              </CardContent>
            </Card>
          </div>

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

          <div className="flex justify-end">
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
