"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { erpFetch } from "@/lib/erp-fetch";
import { DEFAULT_GL_ACCOUNT, DEFAULT_SUB_ACCOUNT } from "@/lib/constants";
import { useErpProgress } from "@/components/erp-progress-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { DatePicker } from "@/components/ui/date-picker";
import { toast } from "sonner";

interface BookingRow {
  id: string;
  booking_number: string;
  start_date: string;
  end_date: string;
  status: string;
  totalRevenue: number;
  totalSR: number;
  balance: number;
  hasOnHold: boolean;
  redDot: boolean;
}

interface RawFolioLine {
  booking_id: string;
  type: string;
  amount: number;
  status: string;
}

export function RevenueRecognitionTab() {
  const supabase = createClient();
  const erpProgress = useErpProgress();
  const [rows, setRows] = useState<BookingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);

  // Filters
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [bookingNo, setBookingNo] = useState("");
  const [statusFilter, setStatusFilter] = useState("open");

  // Selection
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const fetchData = useCallback(async () => {
    setLoading(true);

    const [{ data: bookings }, { data: folioLines }] = await Promise.all([
      supabase.from("bookings").select("id, booking_number, start_date, end_date, status").order("start_date", { ascending: false }),
      supabase.from("folio_lines").select("booking_id, type, amount, status"),
    ]);

    const bookingRows: BookingRow[] = (bookings || []).map((b) => {
      const bLines = (folioLines as RawFolioLine[] || []).filter((l) => l.booking_id === b.id);

      const totalRevenue = bLines
        .filter((l) => l.type === "revenue" && l.status === "posted")
        .reduce((sum, l) => sum + Number(l.amount), 0);

      const totalSR = bLines
        .filter((l) => (l.type === "payment" || l.type === "refund") && l.status === "posted")
        .reduce((sum, l) => sum + Math.abs(Number(l.amount)), 0);

      const balance = totalRevenue - totalSR;
      const hasOnHold = bLines.some((l) => (l.type === "payment" || l.type === "refund") && l.status === "on_hold");
      const redDot = balance !== 0 || hasOnHold;

      return {
        id: b.id,
        booking_number: b.booking_number,
        start_date: b.start_date,
        end_date: b.end_date,
        status: b.status,
        totalRevenue,
        totalSR,
        balance,
        hasOnHold,
        redDot,
      };
    });

    setRows(bookingRows);
    setLoading(false);
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  function applyFilters(data: BookingRow[]) {
    return data.filter((r) => {
      if (startDate && r.end_date < startDate) return false;
      if (endDate && r.end_date > endDate) return false;
      if (bookingNo && !r.booking_number.toLowerCase().includes(bookingNo.toLowerCase())) return false;
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      return true;
    });
  }

  const filtered = applyFilters(rows);
  const totalRevenue = filtered.reduce((sum, r) => sum + r.totalRevenue, 0);
  const totalSR = filtered.reduce((sum, r) => sum + r.totalSR, 0);
  const totalBalance = filtered.reduce((sum, r) => sum + r.balance, 0);

  const selectedRows = filtered.filter((r) => selected.has(r.id));
  const canConfirm = selectedRows.length > 0 && selectedRows.every((r) => r.balance === 0 && !r.hasOnHold);

  async function handleRevenueConfirm() {
    if (!canConfirm) return;
    if (!confirm(`Confirm revenue for ${selectedRows.length} booking(s)? Booking status will change to Completed.`)) return;
    setConfirming(true);
    erpProgress.start([
      `Marking ${selectedRows.length} booking(s) Completed`,
      "Building split GL entries",
      "Syncing to Acumatica ERP",
    ]);
    const { error } = await supabase
      .from("bookings")
      .update({ status: "completed" })
      .in("id", [...selected]);
    if (error) {
      erpProgress.fail(error.message);
      setConfirming(false);
      return;
    }
    else {
      erpProgress.next();
      // Get Revenue transaction code (for accounts)
      const { data: revTx } = await supabase
        .from("transaction_codes")
        .select("debit_account, debit_subaccount, credit_account, credit_subaccount")
        .eq("type", "revenue")
        .limit(1)
        .maybeSingle();

      // Build split GL lines per booking
      type GlLine = { gl_id?: string; branch: string; account: string; sub_account: string; debit_amount: number | null; credit_amount: number | null; transaction_desc: string; folio_line_id?: string };
      const allLines: GlLine[] = [];
      const dates: string[] = [];

      for (const row of selectedRows) {
        // Posted payments/refunds for this booking
        const { data: payments } = await supabase
          .from("folio_lines")
          .select("id, amount, payment_date, created_at, type, transaction_codes(name)")
          .eq("booking_id", row.id)
          .in("type", ["payment", "refund"])
          .eq("status", "posted");

        // folio_line_ids already used in a previous revenue GL for this booking
        const { data: prevEntries } = await supabase
          .from("gl_entries")
          .select("id")
          .like("description", `%${row.booking_number}%Revenue%`);
        const usedIds = new Set<string>();
        if (prevEntries && prevEntries.length > 0) {
          const { data: prevLines } = await supabase
            .from("gl_entry_lines")
            .select("folio_line_id")
            .in("gl_id", (prevEntries as any[]).map((e) => e.id))
            .not("folio_line_id", "is", null);
          (prevLines || []).forEach((l: any) => { if (l.folio_line_id) usedIds.add(l.folio_line_id); });
        }

        const newPayments = (payments as any[] || []).filter((p) => !usedIds.has(p.id));
        // Use signed amounts so refunds (negative) net out properly
        const bookingDelta = Math.round(newPayments.reduce((s: number, p: any) => s + Number(p.amount), 0) * 100) / 100;
        if (bookingDelta <= 0) continue;

        // For each posted payment/refund:
        //   payment (positive) → Dr 20500
        //   refund  (negative) → Cr 20500
        for (const p of newPayments) {
          const payDate = p.payment_date || p.created_at.slice(0, 10);
          dates.push(payDate);
          const amt = Number(p.amount);
          const isRefund = amt < 0;
          allLines.push({
            branch: "ENGO",
            account: revTx?.debit_account || DEFAULT_GL_ACCOUNT.REVENUE_DEBIT,
            sub_account: revTx?.debit_subaccount || DEFAULT_SUB_ACCOUNT.THREE_DASH,
            debit_amount: isRefund ? null : amt,
            credit_amount: isRefund ? Math.abs(amt) : null,
            transaction_desc: `${row.booking_number} ${payDate} ${p.transaction_codes?.name || ""}`.trim(),
            folio_line_id: p.id,
          });
        }
        // Cr REVENUE_CREDIT — one per booking
        allLines.push({
          branch: "ENGO",
          account: revTx?.credit_account || DEFAULT_GL_ACCOUNT.REVENUE_CREDIT,
          sub_account: revTx?.credit_subaccount || DEFAULT_SUB_ACCOUNT.THREE_DASH,
          debit_amount: null,
          credit_amount: bookingDelta,
          transaction_desc: `${row.booking_number} Revenue`,
        });
      }

      if (allLines.length === 0) {
        erpProgress.success(`${selectedRows.length} booking(s) Completed (revenue already recognized)`);
      } else {
        const latestDate = dates.sort().pop() || new Date().toISOString().slice(0, 10);
        const bookingNumbers = selectedRows.map((r) => r.booking_number).join(", ");
        const description = `${bookingNumbers} Revenue`;
        const { data: glData } = await supabase
          .from("gl_entries")
          .insert({ module: "GL", branch: "ENGO", date: latestDate, description, approval_type: "General", source: selectedRows.length === 1 ? "individual" : "batch", status: "pending" })
          .select("id")
          .single();

        if (glData) {
          const glLinesWithId = allLines.map((l) => ({ ...l, gl_id: glData.id }));
          await supabase.from("gl_entry_lines").insert(glLinesWithId);
          erpProgress.next();

          const erpRes = await erpFetch("/api/erp/gl", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              date: latestDate,
              description,
              lines: glLinesWithId.map((l) => ({
                account: l.account,
                sub_account: l.sub_account,
                debit_amount: l.debit_amount,
                credit_amount: l.credit_amount,
                transaction_desc: l.transaction_desc,
              })),
            }),
          });
          const erpData = await erpRes.json();
          if (!erpData.success) {
            erpProgress.fail(`ERP sync failed: ${erpData.error}`);
          } else {
            erpProgress.success(`${selectedRows.length} booking(s) synced${erpData.batchNbr ? ` (${erpData.batchNbr})` : ""}`);
          }
        } else {
          erpProgress.fail("GL creation failed");
        }
      }
      setSelected(new Set());
      fetchData();
    }
    setConfirming(false);
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (selected.size === filtered.length) setSelected(new Set());
    else setSelected(new Set(filtered.map((r) => r.id)));
  }

  return (
    <div className="space-y-4 mt-4">
      {erpProgress.dialog}
      {/* Filters + Revenue Confirm */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label className="text-xs">Start Date</Label>
            <DatePicker value={startDate} onChange={setStartDate} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">End Date</Label>
            <DatePicker value={endDate} onChange={setEndDate} defaultMonth={startDate} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Booking No.</Label>
            <Input className="w-36" value={bookingNo} onChange={(e) => setBookingNo(e.target.value)} placeholder="Search..." />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Booking Status</Label>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v ?? "all")}>
              <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="open">Open</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="ml-auto flex items-end pb-0.5">
            <button
              onClick={handleRevenueConfirm}
              disabled={!canConfirm || confirming}
              title={!canConfirm ? "Select bookings where Balance = 0 and all payments are Posted" : ""}
              className="rounded-md bg-green-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {confirming ? "Confirming..." : "Revenue Confirm"}
            </button>
          </div>
        </div>
        {selectedRows.length > 0 && !canConfirm && (
          <p className="mt-2 text-[11px] text-amber-600">
            ⚠ Some selected bookings still have a non-zero balance or on-hold payments. Please resolve them before confirming.
          </p>
        )}
      </div>

      {/* Table */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white shadow-sm overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <input
                  type="checkbox"
                  checked={selected.size === filtered.length && filtered.length > 0}
                  onChange={toggleAll}
                />
              </TableHead>
              <TableHead className="w-5" />
              <TableHead>Booking No.</TableHead>
              <TableHead>Start Date</TableHead>
              <TableHead>End Date</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Revenue</TableHead>
              <TableHead className="text-right">Sales Remittance</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground py-6">Loading...</TableCell></TableRow>
            ) : filtered.length === 0 ? (
              <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground py-6">No records</TableCell></TableRow>
            ) : filtered.map((row) => (
              <TableRow key={row.id} className={row.redDot ? "bg-red-50/30" : ""}>
                <TableCell>
                  <input type="checkbox" checked={selected.has(row.id)} onChange={() => toggleSelect(row.id)} />
                </TableCell>
                <TableCell>
                  {row.redDot && (
                    <span
                      className="inline-block h-2 w-2 rounded-full bg-red-500"
                      title={row.hasOnHold ? "Has on-hold payments" : "Balance is not zero"}
                    />
                  )}
                </TableCell>
                <TableCell>
                  <a href={`/bookings/${row.id}`} className="text-[#74a2b4] hover:underline text-sm font-medium">
                    {row.booking_number}
                  </a>
                </TableCell>
                <TableCell className="text-sm">{row.start_date || "-"}</TableCell>
                <TableCell className="text-sm">{row.end_date || "-"}</TableCell>
                <TableCell>
                  <Badge
                    variant={row.status === "completed" ? "default" : row.status === "open" ? "outline" : "secondary"}
                    className="text-[10px]"
                  >
                    {row.status}
                  </Badge>
                </TableCell>
                <TableCell className="text-right text-sm">{row.totalRevenue.toLocaleString()}</TableCell>
                <TableCell className="text-right text-sm">{row.totalSR.toLocaleString()}</TableCell>
                <TableCell className={`text-right text-sm font-semibold ${
                  row.balance > 0 ? "text-amber-600" : row.balance < 0 ? "text-red-600" : "text-green-600"
                }`}>
                  {row.balance.toLocaleString()}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <tfoot>
            <tr className="border-t border-[#e5e7eb] bg-[#f9fafb]">
              <td colSpan={6} className="p-2 text-xs text-[#6b7280]">{filtered.length} records</td>
              <td className="p-2 text-right text-sm font-semibold">{totalRevenue.toLocaleString()}</td>
              <td className="p-2 text-right text-sm font-semibold">{totalSR.toLocaleString()}</td>
              <td className={`p-2 text-right text-sm font-semibold ${totalBalance > 0 ? "text-amber-600" : totalBalance < 0 ? "text-red-600" : "text-green-600"}`}>
                {totalBalance.toLocaleString()}
              </td>
            </tr>
          </tfoot>
        </Table>
      </div>
    </div>
  );
}
