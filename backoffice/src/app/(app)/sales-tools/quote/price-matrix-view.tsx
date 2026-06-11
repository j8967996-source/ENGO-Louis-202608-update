"use client";

import { useState, Fragment } from "react";
import { useTourTypePricing } from "./_shared";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Copy, Image as ImageIcon } from "lucide-react";
import { toast } from "sonner";

// 唯讀售價矩陣 — 給客服看全部售價, 一目了然
//   - 滑鼠移到某格: 把該團型(欄) + 人數(列)整條標色, 避免看錯位置
//   - 點價格: 產報價單 (文字 / PNG)
//   - 毛利/成本只給 admin 看 (hover 小框)

const SOUL_PAX = [2, 3, 4, 5, 6, 7];                    // 7 = 7人+
const DAY_PAX = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];  // Day Tour 個別到 12 人

interface Section { key: string; label: string; quoteLabel: string; month: number }
const SOUL_SECTIONS: Section[] = [
  { key: "peak", label: "旺季 (Dec–Jun)", quoteLabel: "旺季 (Dec-Jun)", month: 1 },
  { key: "low", label: "淡季 (Jul–Nov)", quoteLabel: "淡季 (Jul-Nov)", month: 8 },
];
const DAY_SECTIONS: Section[] = [
  { key: "day", label: "全年單一價", quoteLabel: "1 日遊", month: 1 },
];

// Day Tour 欄位 (對應 DB code) + 顯示用標籤
const DAY_DEFS = [
  { code: "DAY-S", header: "Island", sub: "拼船" },
  { code: "DAY-PVT", header: "PV Island", sub: "包船" },
  { code: "DAY-SPEED", header: "Speedboat", sub: "快艇" },
  { code: "DAY-INLAND", header: "Inland", sub: "陸遊" },
  { code: "DAY-SCUDA", header: "Scuda", sub: "水肺潛水" },
];

interface Col { id: string; code: string; name: string; days: number; header: string; sub: string }
interface HoverState {
  col: Col; pax: number; sectionKey: string; sectionLabel: string; month: number; x: number; y: number;
}
interface QuoteCell { code: string; name: string; days: number; seasonLabel: string; pax: number; price: number; paxPlus: boolean }

export function PriceMatrixView({ admin }: { admin: boolean }) {
  const { tourTypes, ready, getSellPrice, getCost, cfg } = useTourTypePricing();
  const [hover, setHover] = useState<HoverState | null>(null);
  const [quoteCell, setQuoteCell] = useState<QuoteCell | null>(null);
  const [customer, setCustomer] = useState("");
  const [tStart, setTStart] = useState("");
  const [tEnd, setTEnd] = useState("");

  const opexPP = cfg.monthlyOpexTWD / Math.max(1, cfg.monthlyPax);

  // SOUL 欄 (S1..S10)
  const soulCols: Col[] = (tourTypes ?? [])
    .filter((t) => /^S\d+$/.test(t.code))
    .map((t) => ({ id: t.id, code: t.code, name: t.name, days: t.duration_days ?? 0, header: t.code, sub: t.name }));
  // Day Tour 欄 (固定順序)
  const dayCols: Col[] = DAY_DEFS.map((d) => {
    const t = (tourTypes ?? []).find((x) => x.code === d.code);
    return t ? { id: t.id, code: t.code, name: t.name, days: t.duration_days ?? 0, header: d.header, sub: d.sub } : null;
  }).filter((c): c is Col => c !== null);

  function priceTWD(tourId: string, pax: number, month: number): number | null {
    const s = getSellPrice(tourId, pax, month);
    if (!s) return null;
    return s.currency === "TWD" ? s.price : s.price * cfg.rate;
  }

  // admin 才算成本/毛利
  const hoverInfo =
    admin && hover
      ? (() => {
          const sell = priceTWD(hover.col.id, hover.pax, hover.month);
          if (sell == null) return null;
          const cost = getCost(hover.col.id, hover.pax, cfg.rate);
          if (!cost) return null;
          const costTWD = cost.perPaxPHP * cfg.rate;
          const opexThis = hover.sectionKey === "day" ? 0 : opexPP; // 日遊不攤固定成本
          return {
            sell,
            costTWD,
            grossMargin: (sell - costTWD) / sell,
            netProfit: sell - costTWD - opexThis,
            netMargin: (sell - costTWD - opexThis) / sell,
            missing: cost.missingCount,
            opexThis,
          };
        })()
      : null;

  const tooltipPos =
    hover && typeof window !== "undefined"
      ? {
          left: hover.x + 14 + 200 > window.innerWidth ? Math.max(8, hover.x - 200 - 14) : hover.x + 14,
          top: hover.y + 14 + 170 > window.innerHeight ? Math.max(8, hover.y - 170) : hover.y + 14,
        }
      : { left: 0, top: 0 };

  // 文字報價單
  function quoteText(c: QuoteCell): string {
    return [
      "═════════════════════════════",
      "     El Nido 2027 報價",
      "═════════════════════════════",
      `日期：${new Date().toLocaleDateString("zh-TW")}`,
      customer ? `客戶：${customer}` : "",
      `團型：${c.code} - ${c.name}${c.days ? ` (${c.days}D)` : ""}`,
      `人數：${c.pax} 人`,
      `方案：${c.seasonLabel}`,
      tStart || tEnd ? `旅遊日期：${tStart} ~ ${tEnd}` : "",
      "───────────────────────────",
      `每人報價：NT$ ${Math.round(c.price).toLocaleString()}`,
      `整團報價：NT$ ${Math.round(c.price * c.pax).toLocaleString()}`,
      "═════════════════════════════",
    ].filter(Boolean).join("\n");
  }

  async function copyText() {
    if (!quoteCell) return;
    try {
      await navigator.clipboard.writeText(quoteText(quoteCell));
      toast.success("已複製文字報價");
    } catch {
      toast.error("複製失敗");
    }
  }

  function openPng() {
    if (!quoteCell) return;
    const c = quoteCell;
    const amount = Math.round(c.price * c.pax);
    const params = new URLSearchParams({
      customer,
      travel_start: tStart,
      travel_end: tEnd,
      item_name: `${c.code} ${c.name}${c.days ? ` ${c.days}D` : ""}`,
      item_price: String(Math.round(c.price)),
      item_qty: String(c.pax),
      item_amount: String(amount),
      total: String(amount),
      lang: "zh",
    });
    window.open(`/api/quotation-png?${params.toString()}`, "_blank");
  }

  function onCellClick(col: Col, section: Section, pax: number, price: number) {
    // SOUL 的 7 = 7人+; 日遊個別 (不加 +)
    const paxPlus = section.key !== "day" && pax === 7;
    setQuoteCell({ code: col.code, name: col.name, days: col.days, seasonLabel: section.quoteLabel, pax, price, paxPlus });
  }

  if (!ready) return <div className="text-sm text-muted-foreground">載入中…</div>;

  return (
    <div className="space-y-5">
      <p className="text-xs text-muted-foreground">
        每格 = 每人售價 (TWD)。滑鼠移到格子會把所在的「團型 + 人數」標色,方便對位;
        <span className="font-medium text-foreground">點一下價格即可產生報價單(文字 / PNG)</span>。
        {admin && " (Admin 另顯示成本/毛利小框)"}
      </p>

      <MatrixTable
        title="SOUL 套裝行程"
        columns={soulCols}
        sections={SOUL_SECTIONS}
        paxTiers={SOUL_PAX}
        plusAt={7}
        hover={hover}
        setHover={setHover}
        priceTWD={priceTWD}
        onCellClick={onCellClick}
      />

      <MatrixTable
        title="Day Tour 一日遊"
        columns={dayCols}
        sections={DAY_SECTIONS}
        paxTiers={DAY_PAX}
        plusAt={null}
        hover={hover}
        setHover={setHover}
        priceTWD={priceTWD}
        onCellClick={onCellClick}
      />

      {/* admin: 成本/毛利小框 */}
      {admin && hover && hoverInfo && (
        <div
          className="pointer-events-none fixed z-50 w-[180px] rounded-lg border border-border bg-card p-2.5 text-xs shadow-lg"
          style={{ left: tooltipPos.left, top: tooltipPos.top }}
        >
          <div className="mb-1 font-semibold">
            {hover.col.code} · {hover.sectionLabel} · {hover.pax}
            {hover.pax === 7 && hover.sectionKey !== "day" ? "人+" : "人"}
          </div>
          <MRow label="售價/人" value={`NT$ ${Math.round(hoverInfo.sell).toLocaleString()}`} />
          <MRow label="成本/人" value={`NT$ ${Math.round(hoverInfo.costTWD).toLocaleString()}`} />
          <MRow label="毛利率" value={`${(hoverInfo.grossMargin * 100).toFixed(1)}%`} strong />
          <MRow
            label="每人淨賺"
            value={`NT$ ${Math.round(hoverInfo.netProfit).toLocaleString()}`}
            strong
            positive={hoverInfo.netProfit >= 0}
          />
          <div className="mt-1 border-t pt-1 text-[10px] text-muted-foreground">
            淨利率 {(hoverInfo.netMargin * 100).toFixed(1)}% · {hoverInfo.opexThis > 0 ? `已扣固定成本 NT$ ${Math.round(hoverInfo.opexThis).toLocaleString()}/人` : "日遊不攤固定成本"}
          </div>
          {hoverInfo.missing > 0 && (
            <div className="mt-1 text-[10px] text-amber-600">⚠ {hoverInfo.missing} 項成本未設,僅供參考</div>
          )}
        </div>
      )}

      {/* 報價單對話框 */}
      <Dialog open={!!quoteCell} onOpenChange={(o) => !o && setQuoteCell(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>產生報價單</DialogTitle>
          </DialogHeader>
          {quoteCell && (
            <div className="space-y-3 py-1">
              <div className="rounded-md bg-muted/50 p-3 text-sm">
                <div className="font-semibold">
                  {quoteCell.code} - {quoteCell.name}
                  {quoteCell.days ? ` (${quoteCell.days}D)` : ""}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {quoteCell.seasonLabel} · {quoteCell.pax}
                  {quoteCell.paxPlus ? "人+" : "人"}
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="text-xs text-muted-foreground">每人</span>
                  <span className="font-bold text-[#0e7490]">NT$ {Math.round(quoteCell.price).toLocaleString()}</span>
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="text-xs text-muted-foreground">整團 ({quoteCell.pax} 人)</span>
                  <span className="font-bold">NT$ {Math.round(quoteCell.price * quoteCell.pax).toLocaleString()}</span>
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-xs">客戶名稱 (選填)</Label>
                <Input value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="例: 王先生" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label className="text-xs">旅遊起日 (選填)</Label>
                  <Input type="date" value={tStart} onChange={(e) => setTStart(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">旅遊迄日 (選填)</Label>
                  <Input type="date" value={tEnd} onChange={(e) => setTEnd(e.target.value)} />
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={copyText}>
              <Copy className="mr-1.5 h-4 w-4" />
              複製文字
            </Button>
            <Button onClick={openPng} className="bg-[#74a2b4] hover:bg-[#5e8a9c]">
              <ImageIcon className="mr-1.5 h-4 w-4" />
              下載 PNG
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MatrixTable({
  title,
  columns,
  sections,
  paxTiers,
  plusAt,
  hover,
  setHover,
  priceTWD,
  onCellClick,
}: {
  title: string;
  columns: Col[];
  sections: Section[];
  paxTiers: number[];
  plusAt: number | null;
  hover: HoverState | null;
  setHover: (h: HoverState | null) => void;
  priceTWD: (tourId: string, pax: number, month: number) => number | null;
  onCellClick: (col: Col, section: Section, pax: number, price: number) => void;
}) {
  if (columns.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <h2 className="text-xl font-bold">{title}</h2>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-[#74a2b4] text-white">
              <th className="sticky left-0 z-10 bg-[#74a2b4] px-3 py-2 text-left font-semibold whitespace-nowrap">
                方案 / 人數
              </th>
              {columns.map((col) => {
                const colOn = hover?.col.id === col.id;
                return (
                  <th
                    key={col.id}
                    className={`px-2 py-2 text-center font-semibold whitespace-nowrap ${colOn ? "bg-[#5b8ba0]" : ""}`}
                  >
                    {col.header}
                    <div className="text-[10px] font-normal text-white/70">{col.sub}</div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sections.map((s) => (
              <Fragment key={s.key}>
                {sections.length > 1 && (
                  <tr className="bg-muted/60">
                    <td colSpan={columns.length + 1} className="px-3 py-1.5 text-xs font-semibold text-muted-foreground">
                      {s.label}
                    </td>
                  </tr>
                )}
                {paxTiers.map((pax) => {
                  const rowOn = hover?.pax === pax && hover?.sectionKey === s.key;
                  return (
                    <tr key={`${s.key}-${pax}`} className="border-t">
                      <td
                        className={`sticky left-0 z-10 px-3 py-1.5 font-medium whitespace-nowrap ${
                          rowOn ? "bg-[#74a2b4]/20" : "bg-card"
                        }`}
                      >
                        {pax}
                        {pax === plusAt ? "人+" : "人"}
                      </td>
                      {columns.map((col) => {
                        const colOn = hover?.col.id === col.id;
                        const exact = colOn && rowOn;
                        const p = priceTWD(col.id, pax, s.month);
                        return (
                          <td
                            key={col.id}
                            onMouseEnter={(e) =>
                              setHover({ col, pax, sectionKey: s.key, sectionLabel: s.label, month: s.month, x: e.clientX, y: e.clientY })
                            }
                            onMouseMove={(e) =>
                              setHover({ col, pax, sectionKey: s.key, sectionLabel: s.label, month: s.month, x: e.clientX, y: e.clientY })
                            }
                            onMouseLeave={() => setHover(null)}
                            onClick={() => p != null && onCellClick(col, s, pax, p)}
                            className={`px-2 py-1.5 text-center tabular-nums transition-colors ${
                              p != null ? "cursor-pointer" : ""
                            } ${
                              exact ? "bg-[#74a2b4] font-bold text-white" : colOn || rowOn ? "bg-[#74a2b4]/15" : ""
                            }`}
                          >
                            {p == null ? <span className="text-muted-foreground">—</span> : Math.round(p).toLocaleString()}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MRow({ label, value, strong, positive }: { label: string; value: string; strong?: boolean; positive?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 py-0.5">
      <span className="text-muted-foreground">{label}</span>
      <span
        className={`tabular-nums ${strong ? "font-semibold" : ""} ${
          positive === undefined ? "" : positive ? "text-emerald-600" : "text-red-600"
        }`}
      >
        {value}
      </span>
    </div>
  );
}
