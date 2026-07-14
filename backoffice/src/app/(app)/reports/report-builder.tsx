"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { todayPH } from "@/lib/utils";
import { BarChart3, Download, RefreshCw } from "lucide-react";

interface BookingRow {
  id: string;
  start_date: string;
  status: string;
  pax: number | null;
  tour_types: { code: string } | null;
  groups: { group_number: string } | null;
  booking_guides: { role: string; guides: { name: string } | null }[];
  guests: { id: string; is_cancelled: boolean }[];
  folio_lines: { type: string; amount: number; status: string }[];
}

// 報價 pax 優先 (團費 = 售價 × pax), 沒填則退回實際非取消旅客數
const paxOf = (b: BookingRow) =>
  b.pax ?? (b.guests?.filter((g) => !g.is_cancelled).length ?? 0);

// 營業額 = folio revenue 行合計 (排除 void; 折扣為負數自然相減)
const amountOf = (b: BookingRow) =>
  (b.folio_lines || [])
    .filter((l) => l.type === "revenue" && l.status !== "void")
    .reduce((s, l) => s + Number(l.amount), 0);

interface Dimension {
  key: string;
  label: string;
  valueOf: (b: BookingRow, today: string) => string;
}

const DIMENSIONS: Dimension[] = [
  { key: "start_date",  label: "Start Date",  valueOf: (b) => b.start_date },
  { key: "start_month", label: "Start Month", valueOf: (b) => b.start_date.slice(0, 7) },
  { key: "start_year",  label: "Start Year",  valueOf: (b) => b.start_date.slice(0, 4) },
  { key: "tour_type",   label: "Tour Type",   valueOf: (b) => b.tour_types?.code ?? "—" },
  { key: "group",       label: "Group",       valueOf: (b) => b.groups?.group_number ?? "Standalone" },
  {
    key: "guide",
    label: "Tour Guide",
    valueOf: (b) =>
      b.booking_guides
        ?.filter((g) => g.role === "guide")
        .map((g) => g.guides?.name)
        .filter(Boolean)
        .join(", ") || "—",
  },
  {
    key: "status",
    label: "Status",
    // open 是衍生狀態: 已出發顯示 ongoing (同 Bookings 列表), 其餘照存
    valueOf: (b, today) =>
      b.status === "open" && today >= b.start_date ? "ongoing" : b.status,
  },
];

interface ReportRow { keys: string[]; bookings: number; pax: number; amount: number }
interface Report { dimLabels: string[]; rows: ReportRow[] }

export function ReportBuilder() {
  const supabase = createClient();
  const today = todayPH();

  const [fromDate, setFromDate] = useState(today.slice(0, 8) + "01"); // 本月 1 號
  const [toDate, setToDate] = useState(today);
  const [selected, setSelected] = useState<Set<string>>(new Set(["start_month"]));
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<Report | null>(null);

  function toggleDim(key: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // Supabase 單次查詢預設最多 1000 筆 → 用 range 分頁把區間內全撈回來
  async function fetchAllBookings(): Promise<BookingRow[]> {
    const PAGE = 1000;
    const all: BookingRow[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await supabase
        .from("bookings")
        .select(
          "id, start_date, status, pax, tour_types(code), groups(group_number), booking_guides(role, guides(name)), guests(id, is_cancelled), folio_lines(type, amount, status)"
        )
        .gte("start_date", fromDate)
        .lte("start_date", toDate)
        .order("start_date", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + PAGE - 1);
      if (error) throw new Error(error.message);
      all.push(...((data as unknown as BookingRow[]) || []));
      if (!data || data.length < PAGE) break;
    }
    return all;
  }

  async function generate() {
    if (!fromDate || !toDate) { toast.error("請先選擇日期區間"); return; }
    if (fromDate > toDate) { toast.error("From 不能晚於 To"); return; }
    setLoading(true);
    try {
      const bookings = await fetchAllBookings();
      const dims = DIMENSIONS.filter((d) => selected.has(d.key));

      const map = new Map<string, ReportRow>();
      for (const b of bookings) {
        const keys = dims.map((d) => d.valueOf(b, today));
        const k = keys.join("\u0000");
        const row = map.get(k) ?? { keys, bookings: 0, pax: 0, amount: 0 };
        row.bookings += 1;
        row.pax += paxOf(b);
        row.amount += amountOf(b);
        map.set(k, row);
      }
      const rows = [...map.values()].sort((a, b) =>
        a.keys.join("\u0000").localeCompare(b.keys.join("\u0000"))
      );
      setReport({ dimLabels: dims.map((d) => d.label), rows });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "報表產生失敗");
    } finally {
      setLoading(false);
    }
  }

  const totals = (report?.rows ?? []).reduce(
    (t, r) => ({ bookings: t.bookings + r.bookings, pax: t.pax + r.pax, amount: t.amount + r.amount }),
    { bookings: 0, pax: 0, amount: 0 }
  );

  function exportCsv() {
    if (!report) return;
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [
      [...report.dimLabels, "Bookings", "PAX", "Amount (NT$)"].map(esc).join(","),
      ...report.rows.map((r) =>
        [...r.keys, r.bookings, r.pax, Math.round(r.amount)].map(esc).join(",")
      ),
      [...report.dimLabels.map((_, i) => (i === 0 ? "Total" : "")), totals.bookings, totals.pax, Math.round(totals.amount)].map(esc).join(","),
    ];
    // BOM 讓 Excel 正確辨識 UTF-8
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `report_${fromDate}_${toDate}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-lg font-semibold text-[#111827]">
          <BarChart3 className="h-5 w-5 text-[#74a2b4]" />
          Report Builder
        </h1>
        <p className="text-xs text-muted-foreground">
          Select date range and grouping dimensions to generate a revenue summary from bookings.
        </p>
      </div>

      <Card>
        <CardContent className="space-y-5 py-5">
          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Date Range (Start Date)
            </h2>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-44 space-y-1">
                <div className="text-xs text-muted-foreground">From</div>
                <DatePicker value={fromDate} onChange={setFromDate} />
              </div>
              <div className="w-44 space-y-1">
                <div className="text-xs text-muted-foreground">To</div>
                <DatePicker value={toDate} onChange={setToDate} defaultMonth={fromDate} />
              </div>
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Group By
            </h2>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {DIMENSIONS.map((d) => {
                const checked = selected.has(d.key);
                return (
                  <label
                    key={d.key}
                    className={`flex h-10 cursor-pointer items-center gap-2.5 rounded-lg border px-3 text-sm transition-colors ${
                      checked
                        ? "border-[#74a2b4] bg-[#74a2b4]/5 font-medium text-[#111827]"
                        : "border-input text-muted-foreground hover:bg-accent/50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleDim(d.key)}
                      className="h-4 w-4 accent-[#74a2b4]"
                    />
                    {d.label}
                  </label>
                );
              })}
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Metrics (Always Included)
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {["Bookings", "PAX", "Amount (NT$)"].map((m) => (
                <Badge key={m} variant="secondary" className="font-normal">{m}</Badge>
              ))}
            </div>
          </section>

          <Button onClick={generate} disabled={loading} className="bg-[#74a2b4] hover:bg-[#628d9e]">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            {loading ? "Generating…" : "Generate Report"}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="py-5">
          {!report ? (
            <div className="flex flex-col items-center gap-2 py-16 text-center">
              <BarChart3 className="h-10 w-10 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground">
                Configure the options above and click <span className="font-medium">Generate Report</span> to see results.
              </p>
            </div>
          ) : report.rows.length === 0 ? (
            <div className="py-16 text-center text-sm text-muted-foreground">
              No bookings found in the selected date range.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm text-muted-foreground">
                  {totals.bookings.toLocaleString()} bookings · {totals.pax.toLocaleString()} pax ·{" "}
                  <span className="font-semibold text-[#0e7490]">
                    NT$ {Math.round(totals.amount).toLocaleString()}
                  </span>
                </div>
                <Button variant="outline" size="sm" onClick={exportCsv}>
                  <Download className="h-4 w-4" />
                  Export CSV
                </Button>
              </div>
              <div className="overflow-x-auto rounded-xl border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {report.dimLabels.map((l) => (
                        <TableHead key={l}>{l}</TableHead>
                      ))}
                      <TableHead className="text-right">Bookings</TableHead>
                      <TableHead className="text-right">PAX</TableHead>
                      <TableHead className="text-right">Amount (NT$)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.rows.map((r, i) => (
                      <TableRow key={i}>
                        {r.keys.map((k, j) => (
                          <TableCell key={j} className="text-sm">{k}</TableCell>
                        ))}
                        <TableCell className="text-right text-sm tabular-nums">{r.bookings.toLocaleString()}</TableCell>
                        <TableCell className="text-right text-sm tabular-nums">{r.pax.toLocaleString()}</TableCell>
                        <TableCell className="text-right text-sm tabular-nums">{Math.round(r.amount).toLocaleString()}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-muted/40 font-semibold">
                      {report.dimLabels.map((_, j) => (
                        <TableCell key={j} className="text-sm">{j === 0 ? "Total" : ""}</TableCell>
                      ))}
                      <TableCell className="text-right text-sm tabular-nums">{totals.bookings.toLocaleString()}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{totals.pax.toLocaleString()}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums text-[#0e7490]">
                        {Math.round(totals.amount).toLocaleString()}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
