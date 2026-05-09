"use client";

import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Copy, AlertTriangle } from "lucide-react";
import { TOURS, getQuote, isPeak, getTG, calcPartnerScenariosForTour } from "@/lib/quote-data";
import { PAX_OPTIONS, MONTHS, TG_LABEL, ExportDialog, AdminBreakdown, PartnerDiscount, usePartnerDiscount } from "./_shared";

export function QuickQuote({ admin }: { admin: boolean }) {
  const [tourName, setTourName] = useState<string>("");
  const [pax, setPax] = useState<number>(4);
  const [month, setMonth] = useState<number>(new Date().getMonth() + 1);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportText, setExportText] = useState("");
  const [partnerDiscount, setPartnerDiscount] = usePartnerDiscount();

  const quote = useMemo(
    () => (tourName ? getQuote(tourName, pax, month) : null),
    [tourName, pax, month],
  );

  const partnerScenarios = useMemo(
    () => (admin && tourName ? calcPartnerScenariosForTour(tourName, month, partnerDiscount) : []),
    [admin, tourName, month, partnerDiscount],
  );

  function handleCopy() {
    if (!quote || !quote.available) return;
    const tour = quote.tour;
    const lines = [
      "═════════════════════════════",
      "     El Nido 2027 報價",
      "═════════════════════════════",
      `日期：${new Date().toLocaleDateString("zh-TW")}`,
      `團型：${tourName} (${tour.days}D)`,
      `行程：${tour.route}`,
      `人數：${pax} 人`,
      `季節：${quote.peak ? "旺季 (Dec-Jun)" : "淡季 (Jul-Nov)"} · ${month}月`,
      "",
      "───────────────────────────",
      `每人報價：NT$ ${quote.suggested.toLocaleString()}`,
      `整團報價：NT$ ${(quote.suggested * pax).toLocaleString()}`,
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
          <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(150px,1fr))]">
            {Object.entries(TOURS).map(([name, t]) => {
              const active = tourName === name;
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => setTourName(name)}
                  title={t.route}
                  className={`rounded-md border px-2.5 py-2 text-left transition-all ${
                    active
                      ? "border-[#74a2b4] bg-[#74a2b4] text-white shadow-sm"
                      : "border-border bg-card hover:border-[#74a2b4] hover:shadow-sm"
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-1">
                    <span className="text-sm font-bold">{name}</span>
                    <span className={`text-[10px] ${active ? "text-white/80" : "text-muted-foreground"}`}>
                      {t.days}D · {TG_LABEL[t.tg] || t.tg}
                    </span>
                  </div>
                  <div className={`mt-0.5 truncate text-[11px] leading-tight ${active ? "text-white/80" : "text-muted-foreground"}`}>
                    {t.route}
                  </div>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* 人數 + 月份 */}
      {tourName && (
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
      {quote && !quote.available && (
        <Card className="border-2 border-red-200 bg-red-50">
          <CardContent className="flex items-center gap-2 py-4 text-red-800">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <span className="font-semibold">{tourName} 淡季（7-11月）不開團</span>
          </CardContent>
        </Card>
      )}

      {quote && quote.available && (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <Card className="border-2 border-[#74a2b4] bg-gradient-to-br from-cyan-50 to-cyan-100">
              <CardContent className="py-4 text-center">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  建議售價（每人）
                </div>
                <div className="my-1 text-4xl font-extrabold tracking-tight text-[#0e7490]">
                  NT$ {quote.suggested.toLocaleString()}
                </div>
                <div className="text-xs text-muted-foreground">
                  整團 NT$ {(quote.suggested * pax).toLocaleString()} · {pax} 人
                </div>
              </CardContent>
            </Card>

            <Card className="border-2 border-amber-300 bg-gradient-to-br from-amber-50 to-amber-100">
              <CardContent className="py-4 text-center">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  最低能報（每人）
                </div>
                <div className="my-1 text-4xl font-extrabold tracking-tight text-amber-700">
                  NT$ {quote.minPrice.toLocaleString()}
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
                cost={quote.cost}
                opexPP={quote.opexPP}
                grossMargin={quote.grossMargin}
                netMargin={quote.netMargin}
                pax={pax}
                tgInfo={{
                  tgType: quote.tour.tg,
                  days: quote.tour.days,
                  perDayPhp: getTG(quote.tour.tg, pax),
                }}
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
