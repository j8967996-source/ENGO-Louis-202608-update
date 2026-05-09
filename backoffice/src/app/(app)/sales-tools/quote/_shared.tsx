"use client";

import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Copy, Handshake } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import type { PartnerScenario } from "@/lib/quote-data";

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
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>報價單</DialogTitle>
        </DialogHeader>
        <Textarea
          id="export-textarea"
          value={text}
          readOnly
          className="min-h-[280px] font-mono text-xs"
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
    <div className="rounded-lg border border-rose-200 bg-rose-50/50 p-3">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-rose-800">
        🔒 內部成本明細（Admin）
      </div>
      <div className="grid gap-2 text-xs sm:grid-cols-2">
        <div className="rounded bg-white/70 px-2 py-1.5">
          <span className="text-muted-foreground">每人成本（PHP）</span>
          <div className="font-semibold">{fmtPhp(cost.totalPHP)}</div>
        </div>
        <div className="rounded bg-white/70 px-2 py-1.5">
          <span className="text-muted-foreground">每人成本（TWD）</span>
          <div className="font-semibold">{fmtTwd(cost.totalTWD)}</div>
        </div>
        <div className="rounded bg-white/70 px-2 py-1.5">
          <span className="text-muted-foreground">毛利率（不含攤分）</span>
          <div className={`font-semibold ${gpColor}`}>{(grossMargin * 100).toFixed(1)}%</div>
        </div>
        <div className="rounded bg-white/70 px-2 py-1.5">
          <span className="text-muted-foreground">淨利率（含攤分）</span>
          <div className={`font-semibold ${npColor}`}>{(netMargin * 100).toFixed(1)}%</div>
        </div>
        <div className="rounded bg-white/70 px-2 py-1.5 sm:col-span-2">
          <span className="text-muted-foreground">每人攤分固定成本</span>
          <div className="font-semibold">{fmtTwd(opexPP)} / 人</div>
        </div>
      </div>

      {Object.keys(cost.byCat).length > 0 && (
        <div className="mt-2 border-t border-rose-200 pt-2">
          <div className="mb-1 text-[10px] font-semibold uppercase text-rose-800">類別小計（PHP 等值）</div>
          <div className="grid gap-1 text-[11px] sm:grid-cols-2">
            {Object.entries(cost.byCat).map(([cat, php]) => (
              <div key={cat} className="flex justify-between rounded bg-white/70 px-2 py-1">
                <span className="text-muted-foreground">{cat}</span>
                <span className="font-medium">{fmtPhp(php)}</span>
              </div>
            ))}
            {tgInfo && cost.tgPhp > 0 && (
              <div className="flex justify-between rounded bg-white/70 px-2 py-1">
                <span className="text-muted-foreground">
                  👨‍✈️ 導遊 {tgInfo.tgType}/{pax}人/{tgInfo.days}天 × ₱{tgInfo.perDayPhp}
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
// Hotel live prices (Cloudbeds 即時牌價, 透過 /api/cloudbeds/rate 撈)
// ================================================================
//
// 用法:
//   const { prices, loading, hasFallback } = useHotelLivePrices({
//     activeItems,                            // { [legacy_item_id]: qty }
//     checkInDate: "2026-05-09",
//   });
// 然後把 prices 傳給 getCustomQuote / calcCost 的 livePrices 參數.
//
// 行為:
//   - mount 時抓一次 hotel_room_types 的 legacy_item_id → row id 對照表
//   - activeItems 有變或 checkInDate 改 → 對所有「有 legacy 對應 + qty>0」的住宿
//     並行打 /api/cloudbeds/rate (check_out 預設 = check_in + 1 天, 拿單晚均價)
//   - 沒設 checkInDate / 沒對應 / Cloudbeds 失敗 → 自動 fallback 到 quote-data.ts 寫死的 price
//
// 注意: 多晚住宿的價格波動沒處理 (永遠拿單日價當每晚價). 若日後需要更精準,
// 可在 quote 頁讓使用者填 check-out, 把 days 帶進來算實際日期區間平均.
export interface LivePrice {
  perPaxPerNight: number;
  source: "cloudbeds_api" | "cloudbeds_cache" | "fallback";
  warning?: string;
  ccy: string;
}

export function useHotelLivePrices({
  activeItems,
  checkInDate,
}: {
  activeItems: Record<string, number>;
  checkInDate: string; // 'YYYY-MM-DD' 或 ''
}): {
  prices: Record<string, LivePrice>;
  loading: boolean;
  hasFallback: boolean; // 任何一筆走 fallback (Cloudbeds 抓不到) → UI 可警告
  ready: boolean;       // 對照表載入完
} {
  const supabase = useMemo(() => createClient(), []);
  const [mapping, setMapping] = useState<Record<string, string> | null>(null);
  const [prices, setPrices] = useState<Record<string, LivePrice>>({});
  const [loading, setLoading] = useState(false);

  // 一次撈 legacy_item_id → hotel_room_types.id 對照表
  useEffect(() => {
    let cancelled = false;
    supabase
      .from("hotel_room_types")
      .select("id, legacy_item_id")
      .not("legacy_item_id", "is", null)
      .then(({ data }) => {
        if (cancelled) return;
        const m: Record<string, string> = {};
        for (const r of (data ?? []) as { id: string; legacy_item_id: string | null }[]) {
          if (r.legacy_item_id) m[r.legacy_item_id] = r.id;
        }
        setMapping(m);
      });
    return () => { cancelled = true; };
  }, [supabase]);

  // 用「有對應 + qty>0 的 legacy_item_id 排序後 join」當依賴 key,
  // 避免把 activeItems 物件當依賴造成多餘 fetch.
  const activeIdsKey = useMemo(() => {
    if (!mapping) return "";
    return Object.entries(activeItems)
      .filter(([, q]) => q > 0)
      .filter(([id]) => mapping[id])
      .map(([id]) => id)
      .sort()
      .join(",");
  }, [activeItems, mapping]);

  useEffect(() => {
    if (!mapping || !checkInDate || !activeIdsKey) {
      setPrices({});
      return;
    }
    const ids = activeIdsKey.split(",").filter(Boolean);
    let cancelled = false;
    setLoading(true);

    const checkOutDate = new Date(new Date(checkInDate).getTime() + 86400000)
      .toISOString().slice(0, 10);

    Promise.all(
      ids.map(async (legacyId): Promise<readonly [string, LivePrice | null]> => {
        const roomTypeId = mapping[legacyId];
        try {
          const res = await fetch(
            `/api/cloudbeds/rate?room_type_id=${roomTypeId}&check_in=${checkInDate}&check_out=${checkOutDate}`,
          );
          if (!res.ok) return [legacyId, null] as const;
          const data = await res.json();
          if (typeof data.per_pax_per_night !== "number") return [legacyId, null] as const;
          return [
            legacyId,
            {
              perPaxPerNight: data.per_pax_per_night,
              source: data.source,
              warning: data.warning,
              ccy: data.ccy,
            },
          ] as const;
        } catch {
          return [legacyId, null] as const;
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      const next: Record<string, LivePrice> = {};
      for (const [id, p] of results) if (p) next[id] = p;
      setPrices(next);
      setLoading(false);
    });

    return () => { cancelled = true; };
  }, [activeIdsKey, checkInDate, mapping]);

  const hasFallback = Object.values(prices).some((p) => p.source === "fallback");
  return { prices, loading, hasFallback, ready: mapping !== null };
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
  discount: number;
  onChange: (n: number) => void;
  scenarios: PartnerScenario[];
  currentPax: number;
}) {
  const fmt = (n: number) => `NT$${Math.round(n).toLocaleString()}`;
  const current = scenarios.find(s => s.pax === currentPax) ?? scenarios[0];

  return (
    <div className="rounded-lg border border-cyan-200 bg-cyan-50/50 p-3">
      <div className="mb-2 flex items-center gap-2">
        <Handshake className="h-3.5 w-3.5 text-cyan-700" />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-800">
          🤝 合作扣減（Admin 試算同業/合作社報價）
        </span>
      </div>

      <div className="mb-2 flex items-center gap-2">
        <span className="text-xs text-muted-foreground">每人扣減（TWD）</span>
        <Input
          type="number"
          min={0}
          step={100}
          value={discount}
          onChange={e => onChange(Math.max(0, Number(e.target.value) || 0))}
          className="h-7 w-28 text-right text-xs"
          placeholder="例：2000"
        />
        <span className="text-[10px] text-muted-foreground">輸入 0 即不扣</span>
      </div>

      {discount > 0 && current?.available && (
        <div className="mb-2 rounded bg-white/70 p-2 text-xs">
          <div className="font-semibold">
            合作價（{currentPax} 人）：<span className="text-cyan-700">{fmt(current.partnerSell)}</span> / 人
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
            {current.netMargin >= 0.15 ? "✅ 健康" : current.netMargin >= 0 ? "⚠️ 微利" : "❌ 虧錢"}
          </div>
        </div>
      )}

      {discount > 0 && (
        <div>
          <div className="mb-1 text-[10px] font-semibold uppercase text-cyan-800">
            📊 同團型 × 各人數合作淨利率
          </div>
          <div className="overflow-x-auto rounded border border-cyan-200 bg-white/70">
            <table className="w-full text-[11px]">
              <thead className="bg-cyan-100/50 text-cyan-900">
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
                      <tr key={s.pax} className={isCurrent ? "bg-cyan-100/40 font-semibold" : ""}>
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
                  const lbl = s.netMargin >= 0.15 ? "✅" : s.netMargin >= 0 ? "⚠️" : "❌";
                  return (
                    <tr key={s.pax} className={isCurrent ? "bg-cyan-100/40 font-semibold" : "border-t border-cyan-100"}>
                      <td className="px-2 py-1 text-center">{s.pax}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{fmt(s.suggested)}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{fmt(s.partnerSell)}</td>
                      <td className={`px-2 py-1 text-right font-semibold tabular-nums ${cls}`}>
                        {(s.netMargin * 100).toFixed(1)}%
                      </td>
                      <td className="px-2 py-1 text-center">{lbl}</td>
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
