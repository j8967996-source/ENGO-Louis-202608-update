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
  // 收入認列的 Acumatica GL BatchNbr — 認列成功後回寫, 尚未認列的是 null
  revenue_erp_ref_nbr: string | null;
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
      // 用 * 而不是列舉欄位: revenue_erp_ref_nbr 要等 migration 跑完才存在,
      // 明確指名的話 PostgREST 會回 42703 讓「整張表」查不到東西 (畫面變空白).
      // 用 * 的話欄位不存在就只是讀不到值, 傳票號碼顯示 "-", 其他功能照常.
      supabase.from("bookings").select("*").order("start_date", { ascending: false }),
      supabase.from("folio_lines").select("booking_id, type, amount, status"),
    ]);

    const bookingRows: BookingRow[] = (bookings || []).map((b) => {
      const bLines = (folioLines as RawFolioLine[] || []).filter((l) => l.booking_id === b.id);

      const totalRevenue = bLines
        .filter((l) => l.type === "revenue" && l.status === "posted")
        .reduce((sum, l) => sum + Number(l.amount), 0);

      // 帶號加總: 退款是負數, 要自動扣抵.
      // 之前這裡是 Math.abs, 等於把退款當成又收了一筆錢 —— 有退款的 booking 算出來的
      // balance 會差「退款金額 x 2」, 導致紅點誤報, 而且 canConfirm 要求 balance === 0,
      // 所以那些 booking 永遠無法用批次 Revenue Confirm.
      // 口徑必須跟 bookings/[id] 的過帳前檢查一致, 不然兩個畫面會對同一筆給出不同答案.
      const totalSR = bLines
        .filter((l) => (l.type === "payment" || l.type === "refund") && l.status === "posted")
        .reduce((sum, l) => sum + Number(l.amount), 0);

      const balance = totalRevenue - totalSR;
      const hasOnHold = bLines.some((l) => (l.type === "payment" || l.type === "refund") && l.status === "on_hold");
      const redDot = balance !== 0 || hasOnHold;

      return {
        id: b.id,
        booking_number: b.booking_number,
        start_date: b.start_date,
        end_date: b.end_date,
        status: b.status,
        revenue_erp_ref_nbr: (b as { revenue_erp_ref_nbr?: string | null }).revenue_erp_ref_nbr ?? null,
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
    // 先固定住這批 row: 後面 fetchData() 會重算 selectedRows, 回滾時需要它們原本的狀態
    const targetRows = selectedRows;

    const { error } = await supabase
      .from("bookings")
      .update({ status: "completed" })
      .in("id", [...selected]);
    if (error) {
      erpProgress.fail(error.message);
      setConfirming(false);
      return;
    }
    erpProgress.next();

    // 原本沒接例外, 而且 ERP 失敗時這批 booking 已經是 Completed 不會還原
    try {
      await pushRevenueGl(targetRows);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      await rollbackBookingStatuses(targetRows);
      erpProgress.fail(`ERP sync failed: ${msg}`);
    }
    setSelected(new Set());
    fetchData();
    setConfirming(false);
  }

  // ERP 過帳失敗時把這批 booking 狀態改回去, 否則列表顯示 Completed 但 ERP 沒有對應傳票.
  // 每筆原本的狀態不一定一樣, 所以依原狀態分組還原.
  async function rollbackBookingStatuses(targetRows: BookingRow[]) {
    const byStatus = new Map<string, string[]>();
    for (const r of targetRows) {
      const ids = byStatus.get(r.status) ?? [];
      ids.push(r.id);
      byStatus.set(r.status, ids);
    }
    for (const [status, ids] of byStatus) {
      const { error } = await supabase.from("bookings").update({ status }).in("id", ids);
      if (error) toast.error(`Rollback failed: ${error.message} — please fix booking status manually`);
    }
  }

  async function pushRevenueGl(targetRows: BookingRow[]) {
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
    // GL 日期 = 選取的「所有」booking 裡最晚的 End Date (行程結束日), 不是付款日也不是操作日.
    // 含下面 bookingDelta <= 0 被 skip 掉的那些 — 使用者勾了幾筆就以那幾筆為準,
    // 畫面看到的 End Date 跟傳票日期要對得起來.
    // (收款確認那條維持用付款日, 那是不同性質的傳票)
    const latestEndDate = targetRows.map((r) => r.end_date).sort().pop();
    // 真的有進這張 GL 的 booking — 傳票號碼只回寫給這些.
    // 被 skip 掉的 (已認列過) 的號碼是上一張傳票的, 不能被這次覆蓋掉.
    const includedIds: string[] = [];

    for (const row of targetRows) {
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
      includedIds.push(row.id);

      // For each posted payment/refund:
      //   payment (positive) → Dr 20500
      //   refund  (negative) → Cr 20500
      for (const p of newPayments) {
        const payDate = p.payment_date || p.created_at.slice(0, 10);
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
      erpProgress.success(`${targetRows.length} booking(s) Completed (revenue already recognized)`);
    } else {
      const latestDate = latestEndDate || new Date().toISOString().slice(0, 10);
      const bookingNumbers = targetRows.map((r) => r.booking_number).join(", ");
      const description = `${bookingNumbers} Revenue`;
      const { data: glData } = await supabase
        .from("gl_entries")
        .insert({ module: "GL", branch: "ENGO", date: latestDate, description, approval_type: "General", source: targetRows.length === 1 ? "individual" : "batch", status: "pending" })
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
        const nbr = erpData.batchNbr ? ` (${erpData.batchNbr})` : "";
        if (erpData.success && erpData.batchNbr) {
          // 收入認列的傳票號碼存兩份 (同 bookings/[id]):
          //   bookings.revenue_erp_ref_nbr — 這批 booking 認列到哪張傳票, 給畫面讀
          //   gl_entries.erp_batch_nbr     — 傳票自己的號碼
          const [{ error: bkNbrError }, { error: glNbrError }] = await Promise.all([
            supabase.from("bookings").update({ revenue_erp_ref_nbr: erpData.batchNbr }).in("id", includedIds),
            supabase.from("gl_entries").update({ erp_batch_nbr: erpData.batchNbr }).eq("id", glData.id),
          ]);
          const nbrError = bkNbrError ?? glNbrError;
          // 寫不進去不影響 ERP (傳票已經建好了), 但畫面上看不到號碼, 所以要講出來
          if (nbrError) toast.warning(`Posted to ERP${nbr} but could not save the voucher number: ${nbrError.message}`);
        }
        if (!erpData.success) {
          await rollbackBookingStatuses(targetRows);
          erpProgress.fail(`ERP sync failed: ${erpData.error}`);
        } else if (erpData.releaseError) {
          // 傳票有進 ERP 但還在 Hold — 不回滾 (回滾會讓人重試而產生第二張傳票), 只提示
          erpProgress.warn(`${targetRows.length} booking(s) synced${nbr} but the GL batch is still ON HOLD in Acumatica — ${erpData.releaseError}`);
        } else {
          erpProgress.success(`${targetRows.length} booking(s) synced${nbr}`);
        }
      } else {
        await rollbackBookingStatuses(targetRows);
        erpProgress.fail("GL creation failed");
      }
    }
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
              <TableHead>傳票號碼</TableHead>
              <TableHead className="text-right">Revenue</TableHead>
              <TableHead className="text-right">Sales Remittance</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-6">Loading...</TableCell></TableRow>
            ) : filtered.length === 0 ? (
              <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-6">No records</TableCell></TableRow>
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
                {/* 收入認列的 GL BatchNbr. 批次認列時同一批 booking 會是同一個號碼 */}
                <TableCell className="text-sm font-mono">{row.revenue_erp_ref_nbr || "-"}</TableCell>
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
              {/* colSpan 涵蓋到「傳票號碼」為止, 後面三欄才是有小計的數字欄 */}
              <td colSpan={7} className="p-2 text-xs text-[#6b7280]">{filtered.length} records</td>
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
