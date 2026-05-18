"use client";

import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Copy, AlertTriangle } from "lucide-react";
import { isPeak, DEFAULTS, SEASON_MARGIN } from "@/lib/quote-data";
import {
  PAX_OPTIONS, MONTHS, ExportDialog, AdminBreakdown, PartnerDiscount,
  usePartnerDiscount, useTourTypePricing,
} from "./_shared";

const RATE = DEFAULTS.rate;       // TWD per PHP
const MONTHLY_OPEX_TWD = DEFAULTS.monthlyOpexTWD;
const MONTHLY_PAX = DEFAULTS.monthlyPax;

function opexPerPaxTWD(): number {
  return MONTHLY_OPEX_TWD / MONTHLY_PAX;
}

export function QuickQuote({ admin }: { admin: boolean }) {
  const [tourId, setTourId] = useState<string>("");
  const [pax, setPax] = useState<number>(4);
  const [month, setMonth] = useState<number>(new Date().getMonth() + 1);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportText, setExportText] = useState("");
  const [partnerDiscount, setPartnerDiscount] = usePartnerDiscount();

  const { tourTypes, ready, getSellPrice, getCost } = useTourTypePricing();
  const selectedTour = useMemo(
    () => tourTypes?.find(t => t.id === tourId) ?? null,
    [tourTypes, tourId],
  );

  // 售價 (從 service_item_prices)
  const sell = useMemo(
    () => (tourId ? getSellPrice(tourId, pax, month) : null),
    [tourId, pax, month, getSellPrice],
  );

  // 成本 (從 tour_type_templates × service_items.cost_price, 按 unit_type 攤分)
  const costResult = useMemo(
    () => (tourId ? getCost(tourId, pax, RATE) : null),
    [tourId, pax, getCost],
  );

  // 售價統一轉 TWD (sell.currency 可能 PHP / TWD)
  const sellTWD = useMemo(() => {
    if (!sell) return null;
    return sell.currency === "TWD" ? sell.price : sell.price * RATE;
  }, [sell]);

  const peak = isPeak(month);
  const targetMargin = peak ? SEASON_MARGIN.peak : SEASON_MARGIN.low;

  // 整套成本 TWD
  const costTWD = costResult ? costResult.perPaxPHP * RATE : 0;
  const opexPP = opexPerPaxTWD();
  const minPrice = Math.round(costTWD + opexPP);
  const grossMargin = sellTWD && sellTWD > 0 ? (sellTWD - costTWD) / sellTWD : 0;
  const netMargin = sellTWD && sellTWD > 0 ? (sellTWD - costTWD - opexPP) / sellTWD : 0;
  const marginShortfall = sellTWD ? (targetMargin - netMargin) : 0;     // > 0 = 未達目標

  // partner scenarios (各人數試算)
  const partnerScenarios = useMemo(() => {
    if (!admin || !tourId || !ready) return [];
    return PAX_OPTIONS.map(p => {
      const s = getSellPrice(tourId, p, month);
      const c = getCost(tourId, p, RATE);
      if (!s || !c) return { pax: p, available: false as const, suggested: 0, partnerSell: 0, netProfit: 0, netMargin: 0 };
      const sTWD = s.currency === "TWD" ? s.price : s.price * RATE;
      const cTWD = c.perPaxPHP * RATE;
      const partnerSell = sTWD * (1 - partnerDiscount);
      const netProfit = partnerSell - cTWD - opexPP;
      const nMargin = partnerSell > 0 ? netProfit / partnerSell : 0;
      return { pax: p, available: true as const, suggested: Math.round(sTWD), partnerSell: Math.round(partnerSell), netProfit: Math.round(netProfit), netMargin: nMargin };
    });
  }, [admin, tourId, month, partnerDiscount, ready, getSellPrice, getCost, opexPP]);

  function handleCopy() {
    if (!sellTWD || !selectedTour) return;
    const days = selectedTour.duration_days ?? 0;
    const lines = [
      "═════════════════════════════",
      "     El Nido 2027 報價",
      "═════════════════════════════",
      `日期：${new Date().toLocaleDateString("zh-TW")}`,
      `團型：${selectedTour.code} - ${selectedTour.name}${days ? ` (${days}D)` : ""}`,
      `人數：${pax} 人`,
      `季節：${peak ? "旺季 (Dec-Jun)" : "淡季 (Jul-Nov)"} · ${month}月`,
      "",
      "───────────────────────────",
      `每人報價：NT$ ${Math.round(sellTWD).toLocaleString()}`,
      `整團報價：NT$ ${Math.round(sellTWD * pax).toLocaleString()}`,
      "═════════════════════════════",
    ];
    setExportText(lines.join("\n"));
    setExportOpen(true);
  }

  return (
    <div className="space-y-3">
      {/* 選團型 */}
      <Card size="sm">
        <CardHeader>
          <CardTitle className="text-xs text-muted-foreground">① 選團型</CardTitle>
        </CardHeader>
        <CardContent>
          {!ready ? (
            <div className="text-xs text-muted-foreground">載入中…</div>
          ) : (tourTypes ?? []).length === 0 ? (
            <div className="text-xs text-muted-foreground">沒有可用的套餐 (請去 /masters/tour-types 新增)</div>
          ) : (
            <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(150px,1fr))]">
              {tourTypes!.map((t) => {
                const active = tourId === t.id;
                const d = t.duration_days, n = t.duration_nights;
                const duration = d != null && n != null ? `${d}D${n}N` : d != null ? `${d}D` : "";
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTourId(t.id)}
                    className={`rounded-md border px-2.5 py-2 text-left transition-all ${
                      active
                        ? "border-[#74a2b4] bg-[#74a2b4] text-white shadow-sm"
                        : "border-border bg-card hover:border-[#74a2b4] hover:shadow-sm"
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-1">
                      <span className="text-sm font-bold">{t.code}</span>
                      {duration && (
                        <span className={`text-[10px] ${active ? "text-white/80" : "text-muted-foreground"}`}>
                          {duration}
                        </span>
                      )}
                    </div>
                    <div className={`mt-0.5 truncate text-[11px] leading-tight ${active ? "text-white/80" : "text-muted-foreground"}`}>
                      {t.name}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 人數 + 月份 */}
      {tourId && (
        <Card size="sm">
          <CardHeader>
            <CardTitle className="text-xs text-muted-foreground">② 人數 & 月份</CardTitle>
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
                    onClick={() => setMonth(m)}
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
                <Badge className="bg-amber-100 text-[10px] text-amber-800 hover:bg-amber-100">旺季</Badge>
              ) : (
                <Badge className="bg-emerald-100 text-[10px] text-emerald-800 hover:bg-emerald-100">淡季</Badge>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* 結果 */}
      {tourId && ready && !sell && (
        <Card className="border-2 border-red-200 bg-red-50">
          <CardContent className="flex items-center gap-2 py-4 text-red-800">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <span className="font-semibold">
              {selectedTour?.code} 在 {month} 月 / {pax} 人沒有售價設定 (請去 /masters/pricing 設定)
            </span>
          </CardContent>
        </Card>
      )}

      {sell && sellTWD != null && (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <Card className="border-2 border-[#74a2b4] bg-gradient-to-br from-cyan-50 to-cyan-100">
              <CardContent className="py-4 text-center">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  建議售價（每人）
                </div>
                <div className="my-1 text-4xl font-extrabold tracking-tight text-[#0e7490]">
                  NT$ {Math.round(sellTWD).toLocaleString()}
                </div>
                <div className="text-xs text-muted-foreground">
                  整團 NT$ {Math.round(sellTWD * pax).toLocaleString()} · {pax} 人
                </div>
              </CardContent>
            </Card>

            <Card className="border-2 border-amber-300 bg-gradient-to-br from-amber-50 to-amber-100">
              <CardContent className="py-4 text-center">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  最低能報（每人）
                </div>
                <div className="my-1 text-4xl font-extrabold tracking-tight text-amber-700">
                  NT$ {minPrice.toLocaleString()}
                </div>
                <div className="flex items-center justify-center gap-1 text-xs text-amber-800">
                  <AlertTriangle className="h-3 w-3" />
                  低於此會虧錢，請先請示主管
                </div>
              </CardContent>
            </Card>
          </div>

          {/* 成本/毛利警示 (僅 admin) — 沒設成本→紅色強提示；毛利不足→黃色提示 */}
          {admin && costResult && costResult.missingCount > 0 && (
            <Card className="border-2 border-rose-300 bg-rose-50">
              <CardContent className="flex items-start gap-2 py-2.5 text-xs text-rose-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-0.5">
                  <div>
                    <span className="font-semibold">毛利率不可信</span> — 套餐內 {costResult.missingCount} 項未設成本價，目前以 0 計算
                  </div>
                  <div className="text-[10px] text-rose-700">
                    去 /masters/service-items 補上 Cost Price · 未設成本：{costResult.items.filter(i => i.source === "missing_cost").map(i => i.code).join(", ")}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {admin && costResult && costResult.missingCount === 0 && marginShortfall > 0 && (
            <Card className="border-2 border-amber-300 bg-amber-50">
              <CardContent className="flex items-start gap-2 py-2.5 text-xs text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <span className="font-semibold">毛利偏低</span> — 目標 {Math.round(targetMargin * 100)}%（{peak ? "旺季" : "淡季"}）／ 實際 {(netMargin * 100).toFixed(1)}%
                </div>
              </CardContent>
            </Card>
          )}

          {admin && (
            <>
              <PartnerDiscount
                discount={partnerDiscount}
                onChange={setPartnerDiscount}
                scenarios={partnerScenarios}
                currentPax={pax}
              />
              <AdminBreakdown
                cost={{ totalTWD: costTWD, totalPHP: costResult?.perPaxPHP ?? 0, byCat: {}, tgPhp: 0 }}
                opexPP={opexPP}
                grossMargin={grossMargin}
                netMargin={netMargin}
                pax={pax}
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
