"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface BookingRow {
  id: string;
  start_date: string | null;
  status: string;
  guests: { id: string; is_cancelled: boolean }[];
  folio_lines: { type: string; amount: number }[];
  tour_types: { code: string } | null;
}
interface MonthStat { month: string; pax: number; bookings: number; revenue: number }

export function Dashboard() {
  const supabase = createClient();
  const [rows, setRows] = useState<BookingRow[] | null>(null);

  useEffect(() => {
    supabase
      .from("bookings")
      .select("id, start_date, status, guests(id, is_cancelled), folio_lines(type, amount), tour_types(code)")
      .then(({ data }) => setRows((data as unknown as BookingRow[]) || []));
  }, []);

  if (!rows) return <div className="text-sm text-muted-foreground">Loading…</div>;

  // 每筆 booking 來客數 = 非取消旅客數
  const paxOf = (b: BookingRow) => b.guests?.filter((x) => !x.is_cancelled).length ?? 0;
  const revOf = (b: BookingRow) =>
    (b.folio_lines || []).filter((l) => l.type === "revenue").reduce((s, l) => s + Number(l.amount), 0);

  // 按出發月份 (start_date YYYY-MM) 分組
  const byMonth = new Map<string, MonthStat>();
  const byTour = new Map<string, number>();
  for (const b of rows) {
    if (b.start_date) {
      const m = b.start_date.slice(0, 7);
      const s = byMonth.get(m) || { month: m, pax: 0, bookings: 0, revenue: 0 };
      s.pax += paxOf(b);
      s.bookings += 1;
      s.revenue += revOf(b);
      byMonth.set(m, s);
    }
    const code = b.tour_types?.code ?? "—";
    byTour.set(code, (byTour.get(code) ?? 0) + paxOf(b));
  }
  const months = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  const maxPax = Math.max(1, ...months.map((m) => m.pax));
  const tours = [...byTour.entries()].sort((a, b) => b[1] - a[1]);
  const maxTour = Math.max(1, ...tours.map(([, n]) => n));

  const totalPax = months.reduce((s, m) => s + m.pax, 0);
  const totalBookings = months.reduce((s, m) => s + m.bookings, 0);
  const totalRev = months.reduce((s, m) => s + m.revenue, 0);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Dashboard</h1>
        <p className="text-xs text-muted-foreground">By departure month. Pax = non-cancelled travelers.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Total Pax" value={`${totalPax.toLocaleString()}`} />
        <StatCard label="Total Bookings" value={`${totalBookings.toLocaleString()}`} />
        <StatCard label="Total Revenue" value={`NT$ ${Math.round(totalRev).toLocaleString()}`} />
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Monthly Pax</CardTitle></CardHeader>
        <CardContent className="space-y-1.5">
          {months.length === 0 ? (
            <div className="text-sm text-muted-foreground">No data</div>
          ) : (
            months.map((m) => (
              <div key={m.month} className="flex items-center gap-2 text-xs">
                <span className="w-16 shrink-0 tabular-nums text-muted-foreground">{m.month}</span>
                <div className="h-4 rounded bg-[#74a2b4]" style={{ width: `${(m.pax / maxPax) * 100}%`, minWidth: m.pax ? 4 : 0 }} />
                <span className="tabular-nums font-medium">{m.pax}</span>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Monthly Report</CardTitle></CardHeader>
          <CardContent>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-1.5">Month</th>
                  <th className="py-1.5 text-right">Pax</th>
                  <th className="py-1.5 text-right">Bookings</th>
                  <th className="py-1.5 text-right">Revenue</th>
                  <th className="py-1.5 text-right">Per Pax</th>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.month} className="border-b last:border-0">
                    <td className="py-1.5">{m.month}</td>
                    <td className="py-1.5 text-right tabular-nums">{m.pax}</td>
                    <td className="py-1.5 text-right tabular-nums">{m.bookings}</td>
                    <td className="py-1.5 text-right tabular-nums">{Math.round(m.revenue).toLocaleString()}</td>
                    <td className="py-1.5 text-right tabular-nums">{m.pax ? Math.round(m.revenue / m.pax).toLocaleString() : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Pax by Tour Type</CardTitle></CardHeader>
          <CardContent className="space-y-1.5">
            {tours.map(([code, n]) => (
              <div key={code} className="flex items-center gap-2 text-xs">
                <span className="w-20 shrink-0 truncate text-muted-foreground">{code}</span>
                <div className="h-4 rounded bg-[#74a2b4]/70" style={{ width: `${(n / maxTour) * 100}%`, minWidth: n ? 4 : 0 }} />
                <span className="tabular-nums font-medium">{n}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="py-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="mt-1 text-2xl font-bold text-[#0e7490]">{value}</div>
      </CardContent>
    </Card>
  );
}
