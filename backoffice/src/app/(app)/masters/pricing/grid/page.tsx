"use client";

import { useEffect, useState, useCallback, Fragment } from "react";
import Link from "next/link";
import { ArrowLeft, Save, Trash2, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { naturalSortByCode } from "@/lib/natural-sort";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { useTourTypePricing, sumOpex } from "../../../sales-tools/quote/_shared";

// 售價矩陣編輯頁 — SOUL 套裝 + Day Tour 一日遊 的「Group Fee」售價
//
// 資料模型 (service_item_prices):
//   - service_item = GF (Group Fee), 幣別 TWD
//   - 一格 = 一筆 row: tour_type_id × tier(pax) × 區段(effective_from/to)
//   - SOUL: 旺季 2025-12-01~2026-06-30 / 淡季 2026-07-01~2026-11-30
//   - Day Tour: 全年 2025-01-01~2099-12-31 (單一價)

const SOUL_PAX = [2, 3, 4, 5, 6, 7];                    // 7 = 7人+ (tier_max 12)
const DAY_PAX = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];  // Day Tour 個別到 12 人

interface Section { key: string; label: string; from: string; to: string }
const SOUL_SECTIONS: Section[] = [
  { key: "peak", label: "旺季 (Dec–Jun)", from: "2025-12-01", to: "2026-06-30" },
  { key: "low", label: "淡季 (Jul–Nov)", from: "2026-07-01", to: "2026-11-30" },
];
const DAY_SECTIONS: Section[] = [
  { key: "day", label: "全年單一價", from: "2025-01-01", to: "2099-12-31" },
];
const SECTION_DATES: Record<string, { from: string; to: string }> = {
  peak: { from: "2025-12-01", to: "2026-06-30" },
  low: { from: "2026-07-01", to: "2026-11-30" },
  day: { from: "2025-01-01", to: "2099-12-31" },
};

// Day Tour 欄位 (DB code → 顯示標籤), 固定順序
const DAY_DEFS = [
  { code: "DAY-S", header: "Island", sub: "拼船" },
  { code: "DAY-PVT", header: "PV Island", sub: "包船" },
  { code: "DAY-SPEED", header: "Speedboat", sub: "快艇" },
  { code: "DAY-INLAND", header: "Inland", sub: "陸遊" },
  { code: "DAY-SCUDA", header: "Scuda", sub: "水肺潛水" },
];

interface TourTypeRow { id: string; code: string; name: string }
interface Col { id: string; code: string; header: string; sub: string }
interface PriceRow {
  id: string;
  tour_type_id: string;
  tier_min: number;
  tier_max: number | null;
  unit_price: number;
  effective_from: string;
}

// effective_from → 區段 key
function sectionOf(effectiveFrom: string): string {
  if (effectiveFrom === "2026-07-01") return "low";
  if (effectiveFrom === "2025-12-01") return "peak";
  return "day"; // 2025-01-01 等 = 全年
}
function cellKey(tourId: string, section: string, pax: number) {
  return `${tourId}|${section}|${pax}`;
}
function sectionLabelShort(key: string) {
  return key === "peak" ? "旺季" : key === "low" ? "淡季" : "全年";
}

export default function PricingGridPage() {
  const supabase = createClient();
  const [soulCols, setSoulCols] = useState<Col[]>([]);
  const [dayCols, setDayCols] = useState<Col[]>([]);
  const [gfId, setGfId] = useState<string | null>(null);
  const [original, setOriginal] = useState<Map<string, { id: string | null; price: number | null }>>(new Map());
  const [draft, setDraft] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const { getCost, ready: costReady, cfg } = useTourTypePricing();
  const opexPP = cfg.monthlyOpexTWD / Math.max(1, cfg.monthlyPax);
  const [hover, setHover] = useState<{ tourId: string; tourCode: string; season: string; pax: number; x: number; y: number } | null>(null);
  // 成本參數編輯區塊
  const [showCfg, setShowCfg] = useState(false);
  const [cfgDraft, setCfgDraft] = useState(cfg);
  const [savingCfg, setSavingCfg] = useState(false);
  useEffect(() => { setCfgDraft(cfg); }, [cfg]);

  function setOpexItem(idx: number, patch: Partial<{ label: string; amount: number }>) {
    setCfgDraft((p) => ({ ...p, opexItems: p.opexItems.map((it, i) => (i === idx ? { ...it, ...patch } : it)) }));
  }
  function addOpexItem() {
    setCfgDraft((p) => ({ ...p, opexItems: [...p.opexItems, { label: "", amount: 0 }] }));
  }
  function removeOpexItem(idx: number) {
    setCfgDraft((p) => ({ ...p, opexItems: p.opexItems.filter((_, i) => i !== idx) }));
  }

  async function saveCfg() {
    setSavingCfg(true);
    const { error } = await supabase.from("quote_config").upsert({
      id: 1,
      monthly_opex_twd: sumOpex(cfgDraft.opexItems),
      monthly_pax: cfgDraft.monthlyPax,
      rate_twd_per_php: cfgDraft.rate,
      guide_day_rate_twd: cfgDraft.guideDayRate,
      opex_items: cfgDraft.opexItems,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      toast.error(error.message.includes("quote_config") ? "找不到 quote_config 表，請先在 Supabase 跑 migration" : error.message);
      setSavingCfg(false);
      return;
    }
    toast.success("已儲存成本參數，重新整理套用");
    setTimeout(() => location.reload(), 700);
  }

  const fetchData = useCallback(async () => {
    setLoading(true);
    const [ttRes, gfRes] = await Promise.all([
      supabase.from("tour_types").select("id, code, name").eq("active", true).order("code"),
      supabase.from("service_items").select("id").eq("code", "GF").single(),
    ]);
    const all = (ttRes.data || []) as TourTypeRow[];
    // SOUL 欄 (S1..S10, 自然排序)
    const soul = (naturalSortByCode(all.filter((t) => /^S\d+$/.test(t.code))) as TourTypeRow[]).map(
      (t): Col => ({ id: t.id, code: t.code, header: t.code, sub: t.name }),
    );
    // Day Tour 欄 (固定順序 + 自訂標籤)
    const day = DAY_DEFS.map((d): Col | null => {
      const t = all.find((x) => x.code === d.code);
      return t ? { id: t.id, code: t.code, header: d.header, sub: d.sub } : null;
    }).filter((c): c is Col => c !== null);
    setSoulCols(soul);
    setDayCols(day);
    const gf = (gfRes.data as { id: string } | null)?.id ?? null;
    setGfId(gf);

    const allCols = [...soul, ...day];
    const orig = new Map<string, { id: string | null; price: number | null }>();
    if (gf && allCols.length) {
      const { data: prices } = await supabase
        .from("service_item_prices")
        .select("id, tour_type_id, tier_min, tier_max, unit_price, effective_from")
        .eq("service_item_id", gf)
        .eq("tier_unit", "pax")
        .in("tour_type_id", allCols.map((t) => t.id));
      for (const r of (prices || []) as PriceRow[]) {
        if (r.tier_min < 2 || r.tier_min > 12) continue;
        orig.set(cellKey(r.tour_type_id, sectionOf(r.effective_from), r.tier_min), {
          id: r.id,
          price: Number(r.unit_price),
        });
      }
    }
    // 補空格 (id=null), 方便新增
    const fill = (cols: Col[], sections: Section[], paxTiers: number[]) => {
      for (const c of cols) for (const s of sections) for (const pax of paxTiers) {
        const k = cellKey(c.id, s.key, pax);
        if (!orig.has(k)) orig.set(k, { id: null, price: null });
      }
    };
    fill(soul, SOUL_SECTIONS, SOUL_PAX);
    fill(day, DAY_SECTIONS, DAY_PAX);

    const d = new Map<string, string>();
    for (const [k, v] of orig) d.set(k, v.price == null ? "" : String(v.price));
    setOriginal(orig);
    setDraft(d);
    setLoading(false);
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  function isDirty(key: string): boolean {
    const o = original.get(key);
    const dv = draft.get(key) ?? "";
    const origStr = o?.price == null ? "" : String(o.price);
    return dv.trim() !== origStr;
  }

  const dirtyKeys = [...draft.keys()].filter((k) => isDirty(k));

  function setCell(key: string, value: string) {
    setDraft((prev) => {
      const next = new Map(prev);
      next.set(key, value);
      return next;
    });
  }

  async function handleSave() {
    if (!dirtyKeys.length) return;
    setSaving(true);

    const updates: { id: string; unit_price: number }[] = [];
    const inserts: Record<string, unknown>[] = [];
    for (const key of dirtyKeys) {
      const [tourId, section, paxStr] = key.split("|");
      const raw = (draft.get(key) ?? "").trim();
      if (raw === "") continue;
      const price = Number(raw);
      if (!Number.isFinite(price) || price < 0) {
        toast.error(`數值不合法: ${raw}`);
        setSaving(false);
        return;
      }
      const o = original.get(key);
      const pax = Number(paxStr);
      if (o?.id) {
        updates.push({ id: o.id, unit_price: price });
      } else {
        if (!gfId) {
          toast.error("找不到 GF 服務項目,無法新增這格價格;請重新整理後再試");
          setSaving(false);
          return;
        }
        const dates = SECTION_DATES[section];
        // SOUL 的 7 = 7人+ (tier_max 12); Day Tour 個別 (tier_max = pax)
        const isDay = dayCols.some((c) => c.id === tourId);
        const tierMax = !isDay && pax === 7 ? 12 : pax;
        inserts.push({
          service_item_id: gfId,
          tour_type_id: tourId,
          tier_unit: "pax",
          tier_min: pax,
          tier_max: tierMax,
          unit_price: price,
          currency: "TWD",
          effective_from: dates.from,
          effective_to: dates.to,
        });
      }
    }

    if (!updates.length && !inserts.length) {
      toast.info("沒有可儲存的變更(空白格不會寫入)");
      setSaving(false);
      return;
    }

    const results = await Promise.all([
      ...updates.map((u) => supabase.from("service_item_prices").update({ unit_price: u.unit_price }).eq("id", u.id)),
      inserts.length ? supabase.from("service_item_prices").insert(inserts) : Promise.resolve({ error: null }),
    ]);
    const err = results.find((r) => r.error)?.error;
    if (err) {
      toast.error(`儲存失敗: ${err.message}`);
    } else {
      toast.success(`已儲存 ${updates.length + inserts.length} 筆`);
      await fetchData();
    }
    setSaving(false);
  }

  // hover 的格子 → 成本/毛利 (用該格草稿售價)
  const hoverInfo = (() => {
    if (!hover || !costReady) return null;
    const sell = Number((draft.get(cellKey(hover.tourId, hover.season, hover.pax)) ?? "").trim());
    if (!Number.isFinite(sell) || sell <= 0) return null;
    const cost = getCost(hover.tourId, hover.pax, cfg.rate);
    if (!cost) return null;
    const costTWD = cost.perPaxPHP * cfg.rate;
    const opexThis = hover.season === "day" ? 0 : opexPP; // 日遊不攤固定成本
    return {
      sell,
      costTWD,
      grossMargin: (sell - costTWD) / sell,
      netProfit: sell - costTWD - opexThis,
      netMargin: (sell - costTWD - opexThis) / sell,
      missing: cost.missingCount,
      opexThis,
    };
  })();

  const tooltipPos = hover && typeof window !== "undefined"
    ? {
        left: hover.x + 14 + 200 > window.innerWidth ? Math.max(8, hover.x - 200 - 14) : hover.x + 14,
        top: hover.y + 14 + 170 > window.innerHeight ? Math.max(8, hover.y - 170) : hover.y + 14,
      }
    : { left: 0, top: 0 };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href="/masters/pricing" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />
            清單
          </Link>
          <h1 className="text-2xl font-bold">售價矩陣</h1>
        </div>
        <Button onClick={handleSave} disabled={saving || dirtyKeys.length === 0}>
          <Save className="mr-1.5 h-4 w-4" />
          {saving ? "儲存中…" : dirtyKeys.length ? `儲存變更 (${dirtyKeys.length})` : "無變更"}
        </Button>
      </div>

      <p className="text-xs text-muted-foreground">
        每格 = 每人售價 (TWD)。改過的格子會標黃,按右上「儲存變更」一次寫回。空白格代表沒設定;留空不會動到資料。
      </p>

      {loading ? (
        <div className="text-sm text-muted-foreground">載入中…</div>
      ) : (
        <div className="space-y-5">
          <GridMatrix title="SOUL 套裝行程" columns={soulCols} sections={SOUL_SECTIONS} paxTiers={SOUL_PAX} plusAt={7} draft={draft} isDirty={isDirty} setCell={setCell} setHover={setHover} />
          <GridMatrix title="Day Tour 一日遊" columns={dayCols} sections={DAY_SECTIONS} paxTiers={DAY_PAX} plusAt={null} draft={draft} isDirty={isDirty} setCell={setCell} setHover={setHover} />
        </div>
      )}

      {/* 成本參數編輯區塊 (最下面) */}
      <div className="rounded-md border">
        <button
          type="button"
          onClick={() => setShowCfg((v) => !v)}
          className="flex w-full items-center justify-between px-3 py-2 text-sm font-medium hover:bg-muted/50"
        >
          <span>⚙️ 成本參數(固定成本 / 匯率 / 導遊費)</span>
          <span className="text-xs text-muted-foreground">{showCfg ? "收合 ▲" : "展開編輯 ▼"}</span>
        </button>
        {showCfg && (
          <div className="space-y-4 border-t p-3">
            <div className="space-y-2">
              <div className="text-xs font-semibold">月固定成本明細 (TWD/月)</div>
              <div className="space-y-1.5">
                {cfgDraft.opexItems.map((it, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={it.label}
                      placeholder="項目名稱"
                      onChange={(e) => setOpexItem(idx, { label: e.target.value })}
                      className="flex-1 rounded border border-border bg-transparent px-2 py-1.5 text-sm outline-none focus:border-[#74a2b4]"
                    />
                    <input
                      type="number"
                      step={1000}
                      value={it.amount}
                      onChange={(e) => setOpexItem(idx, { amount: Number(e.target.value) })}
                      className="w-32 rounded border border-border bg-transparent px-2 py-1.5 text-right text-sm tabular-nums outline-none focus:border-[#74a2b4]"
                    />
                    <button
                      type="button"
                      onClick={() => removeOpexItem(idx)}
                      className="rounded p-1.5 text-red-400 hover:bg-red-50 hover:text-red-600"
                      title="刪除這項"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between">
                <button type="button" onClick={addOpexItem} className="flex items-center gap-1 text-xs text-[#0e7490] hover:underline">
                  <Plus className="h-3.5 w-3.5" /> 新增項目
                </button>
                <span className="text-sm font-semibold tabular-nums">合計 NT$ {sumOpex(cfgDraft.opexItems).toLocaleString()}/月</span>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <CfgField label="月成團人次 (人)" value={cfgDraft.monthlyPax} step={1} onChange={(v) => setCfgDraft((p) => ({ ...p, monthlyPax: v }))} />
              <CfgField label="匯率 (TWD/PHP)" value={cfgDraft.rate} step={0.001} onChange={(v) => setCfgDraft((p) => ({ ...p, rate: v }))} />
              <CfgField label="導遊費 (TWD/天·整團)" value={cfgDraft.guideDayRate} step={100} onChange={(v) => setCfgDraft((p) => ({ ...p, guideDayRate: v }))} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
              <span className="text-xs text-muted-foreground">
                每人固定成本攤分 = NT$ {Math.round(sumOpex(cfgDraft.opexItems) / Math.max(1, cfgDraft.monthlyPax)).toLocaleString()}/人
                (合計 {sumOpex(cfgDraft.opexItems).toLocaleString()} ÷ {cfgDraft.monthlyPax})。儲存後頁面會重新整理套用(未存的售價格子會清掉)。
              </span>
              <Button size="sm" onClick={saveCfg} disabled={savingCfg}>{savingCfg ? "儲存中…" : "儲存設定"}</Button>
            </div>
          </div>
        )}
      </div>

      {/* hover 小框 */}
      {hover && hoverInfo && (
        <div
          className="pointer-events-none fixed z-50 w-[180px] rounded-lg border border-border bg-card p-2.5 text-xs shadow-lg"
          style={{ left: tooltipPos.left, top: tooltipPos.top }}
        >
          <div className="mb-1 font-semibold">
            {hover.tourCode} · {sectionLabelShort(hover.season)} · {hover.pax}{hover.pax === 7 && hover.season !== "day" ? "人+" : "人"}
          </div>
          <Row label="售價/人" value={`NT$ ${Math.round(hoverInfo.sell).toLocaleString()}`} />
          <Row label="成本/人" value={`NT$ ${Math.round(hoverInfo.costTWD).toLocaleString()}`} />
          <Row label="毛利率" value={`${(hoverInfo.grossMargin * 100).toFixed(1)}%`} strong />
          <Row label="每人淨賺" value={`NT$ ${Math.round(hoverInfo.netProfit).toLocaleString()}`} strong positive={hoverInfo.netProfit >= 0} />
          <div className="mt-1 border-t pt-1 text-[10px] text-muted-foreground">
            淨利率 {(hoverInfo.netMargin * 100).toFixed(1)}% · {hoverInfo.opexThis > 0 ? `已扣固定成本 NT$ ${Math.round(hoverInfo.opexThis).toLocaleString()}/人` : "日遊不攤固定成本"}
          </div>
          {hoverInfo.missing > 0 && (
            <div className="mt-1 text-[10px] text-amber-600">⚠ {hoverInfo.missing} 項成本未設,僅供參考</div>
          )}
        </div>
      )}
    </div>
  );
}

function GridMatrix({
  title,
  columns,
  sections,
  paxTiers,
  plusAt,
  draft,
  isDirty,
  setCell,
  setHover,
}: {
  title: string;
  columns: Col[];
  sections: Section[];
  paxTiers: number[];
  plusAt: number | null;
  draft: Map<string, string>;
  isDirty: (key: string) => boolean;
  setCell: (key: string, value: string) => void;
  setHover: (h: { tourId: string; tourCode: string; season: string; pax: number; x: number; y: number } | null) => void;
}) {
  if (columns.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <h2 className="text-xl font-bold">{title}</h2>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-[#74a2b4] text-white">
              <th className="sticky left-0 z-10 bg-[#74a2b4] px-3 py-2 text-left font-semibold whitespace-nowrap">區段 / 人數</th>
              {columns.map((col) => (
                <th key={col.id} className="px-2 py-2 text-center font-semibold whitespace-nowrap">
                  {col.header}
                  <div className="text-[10px] font-normal text-white/70">{col.sub}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sections.map((s) => (
              <Fragment key={s.key}>
                {sections.length > 1 && (
                  <tr className="bg-muted/60">
                    <td colSpan={columns.length + 1} className="px-3 py-1.5 text-xs font-semibold text-muted-foreground">{s.label}</td>
                  </tr>
                )}
                {paxTiers.map((pax) => (
                  <tr key={`${s.key}-${pax}`} className="border-t">
                    <td className="sticky left-0 z-10 bg-card px-3 py-1 font-medium whitespace-nowrap">
                      {pax}{pax === plusAt ? "人+" : "人"}
                    </td>
                    {columns.map((col) => {
                      const key = cellKey(col.id, s.key, pax);
                      const dirty = isDirty(key);
                      return (
                        <td key={col.id} className="px-1 py-1 text-center">
                          <input
                            type="number"
                            inputMode="numeric"
                            value={draft.get(key) ?? ""}
                            onChange={(e) => setCell(key, e.target.value)}
                            onMouseEnter={(e) => setHover({ tourId: col.id, tourCode: col.code, season: s.key, pax, x: e.clientX, y: e.clientY })}
                            onMouseMove={(e) => setHover({ tourId: col.id, tourCode: col.code, season: s.key, pax, x: e.clientX, y: e.clientY })}
                            onMouseLeave={() => setHover(null)}
                            className={`w-[72px] rounded border px-1.5 py-1 text-center text-sm tabular-nums outline-none focus:border-[#74a2b4] ${
                              dirty ? "border-amber-400 bg-amber-50 font-semibold" : "border-border bg-transparent"
                            }`}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CfgField({ label, value, step, onChange }: { label: string; value: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <input
        type="number"
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full rounded border border-border bg-transparent px-2 py-1.5 text-sm tabular-nums outline-none focus:border-[#74a2b4]"
      />
    </label>
  );
}

function Row({ label, value, strong, positive }: { label: string; value: string; strong?: boolean; positive?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 py-0.5">
      <span className="text-muted-foreground">{label}</span>
      <span className={`tabular-nums ${strong ? "font-semibold" : ""} ${positive === undefined ? "" : positive ? "text-emerald-600" : "text-red-600"}`}>
        {value}
      </span>
    </div>
  );
}
