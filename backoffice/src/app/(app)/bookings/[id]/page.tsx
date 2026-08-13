"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Trash2, ChevronDown, ClipboardList, Receipt, FileText, CalendarCheck, Wallet, Package, Hotel, Plane } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { erpFetch } from "@/lib/erp-fetch";
import { useUserMap } from "@/lib/use-user-map";
import { useErpProgress } from "@/components/erp-progress-dialog";
import { formatDateTime } from "@/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { useRole } from "@/components/role-provider";
import { can } from "@/lib/permissions";
import { BookingHeader } from "@/components/booking/booking-header";
import { LineBindButton } from "@/components/booking/line-bind-button";
import { OrdersTab } from "@/components/booking/orders-tab";
import { QuotationTab } from "@/components/booking/quotation-tab";
import { FolioTab } from "@/components/booking/folio-tab";
import { CostTab } from "@/components/booking/cost-tab";
import { HttSection } from "@/components/booking/htt-section";

export interface BookingData {
  id: string;
  booking_number: string;
  start_date: string;
  end_date: string;
  // 收入認列的 Acumatica GL BatchNbr (批次認列時同一批 booking 共用同一個號碼)
  revenue_erp_ref_nbr: string | null;
  representative_name: string;
  representative_contact: string | null;
  special_notes: string | null;
  group_id: string | null;
  tour_type_id: string;
  status: string;
  created_by: string | null;
  is_custom: boolean;
  custom_type: string | null;
  line_user_id: string | null;
  itinerary_image_url: string | null;   // 行程表 PNG 的公開 URL (單一, 可換)
  tour_types: { id: string; code: string; name: string } | null;
  groups: { id: string; group_number: string; start_date: string; end_date: string } | null;
  booking_guides: {
    id: string;
    guide_id: string;
    role: string;
    guides: { id: string; name: string; calendar_color: string };
  }[];
  hotel_reservations: { id: string; reservation_data: any }[];
  flights: { id: string; flight_time: string | null }[];
  guests: { id: string; name_en: string; name_zh: string | null; age: number | null; gender: string | null; is_cancelled: boolean }[];
  updated_at?: string | null;
  updated_by?: string | null;
}

export default function BookingDetailPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const from = searchParams.get("from");
  const id = params.id as string;
  const isNew = id === "new";
  const supabase = createClient();
  const role = useRole();

  const [booking, setBooking] = useState<BookingData | null>(null);
  const { nameOf } = useUserMap();
  const erpProgress = useErpProgress();
  const [loading, setLoading] = useState(!isNew);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Invoice / Confirmation 選人 Dialog (共用)
  const [docDialogOpen, setDocDialogOpen] = useState(false);
  const [docType, setDocType] = useState<"invoice" | "confirmation">("invoice");
  const [invoiceGuests, setInvoiceGuests] = useState<{ id: string; name_en: string; name_zh: string | null }[]>([]);
  const [selectedGuestIds, setSelectedGuestIds] = useState<Set<string>>(new Set());

  // Cost summary
  const [costPHP, setCostPHP] = useState(0);
  const [revenueTWD, setRevenueTWD] = useState(0);
  const [exchangeRate, setExchangeRate] = useState<number>(1.94);
  const [reimbursementCompleted, setReimbursementCompleted] = useState(false);

  useEffect(() => {
    if (!isNew) {
      fetchBooking();
      fetchCostSummary();
    }
  }, [id]);

  async function fetchBooking() {
    setLoading(true);
    const { data, error } = await supabase
      .from("bookings")
      .select(
        "*, tour_types(id, code, name), groups(id, group_number, start_date, end_date), booking_guides(id, guide_id, role, guides(id, name, calendar_color)), hotel_reservations(id, reservation_data), flights(id, flight_time), guests(id, name_en, name_zh, age, gender, is_cancelled)"
      )
      .eq("id", id)
      .single();
    if (error) {
      toast.error("Booking not found");
    } else {
      setBooking(data as unknown as BookingData);
      const stored = (data as any).exchange_rate;
      if (stored) {
        setExchangeRate(Number(stored));
      } else {
        // DB 沒匯率 -> 抓 booking 建立日當天的 ERP 匯率 (失敗則 fallback 最接近的歷史 booking), 寫回 DB.
        const createdAt = (data as any).created_at;
        const bookingDate = typeof createdAt === "string" ? createdAt.slice(0, 10) : new Date().toISOString().slice(0, 10);
        autoFetchExchangeRate(bookingDate);
      }
    }
    setLoading(false);
  }

  async function autoFetchExchangeRate(bookingDate: string) {
    try {
      const res = await erpFetch(
        `/api/acumatica/currency-rate?date=${bookingDate}&toCurrency=PHP&fromCurrency=TWD`
      );
      if (!res.ok) return;
      const json = await res.json();
      const rate = Number(json?.rate);
      if (!rate || !isFinite(rate)) return;
      const rounded = Math.round(rate * 10000) / 10000;
      setExchangeRate(rounded);
      setBooking((prev) => (prev ? { ...prev, exchange_rate: rounded } as BookingData : prev));
      await supabase.from("bookings").update({ exchange_rate: rounded }).eq("id", id);
      if (json.source === "fallback") {
        toast.info(`匯率: ERP 取不到 ${bookingDate} 匯率, 套用最接近的歷史匯率 ${rounded}`);
      } else {
        toast.success(`匯率已從 ERP 同步 (${bookingDate}): ${rounded}`);
      }
    } catch (err) {
      console.warn("[exchange-rate] auto-fetch failed:", err);
      toast.error("匯率自動同步失敗, 請手動輸入");
    }
  }

  async function fetchCostSummary() {
    // Revenue (TWD) — sum of posted revenue folio lines (already net of discount)
    const { data: revLines } = await supabase
      .from("folio_lines")
      .select("amount")
      .eq("booking_id", id)
      .eq("type", "revenue")
      .eq("status", "posted");
    const rev = (revLines || []).reduce((s, l: any) => s + Number(l.amount), 0);
    setRevenueTWD(rev);

    // Cost (PHP) — split by bill.allocation_rule (booking | pax)
    const { data: allocs } = await supabase
      .from("bill_allocations")
      .select("bill_id, bills(amount, status, type, allocation_rule)")
      .eq("booking_id", id);

    const billIds = (allocs || []).map((a: any) => a.bill_id);
    const allocsByBill: Record<string, string[]> = {};
    if (billIds.length > 0) {
      const { data: allAllocs } = await supabase
        .from("bill_allocations")
        .select("bill_id, booking_id")
        .in("bill_id", billIds);
      (allAllocs || []).forEach((a: any) => {
        if (!allocsByBill[a.bill_id]) allocsByBill[a.bill_id] = [];
        allocsByBill[a.bill_id].push(a.booking_id);
      });
    }

    // Pax for all booking_ids referenced
    const allBookingIds = Array.from(new Set(Object.values(allocsByBill).flat()));
    const paxByBooking: Record<string, number> = {};
    if (allBookingIds.length > 0) {
      const { data: guests } = await supabase
        .from("guests")
        .select("booking_id")
        .eq("is_cancelled", false)
        .in("booking_id", allBookingIds);
      (guests || []).forEach((g: any) => { paxByBooking[g.booking_id] = (paxByBooking[g.booking_id] || 0) + 1; });
    }

    let totalCost = 0;
    let hasCompletedReimbursement = false;
    (allocs || []).forEach((a: any) => {
      const billAllocs = allocsByBill[a.bill_id] || [];
      const totalCount = billAllocs.length || 1;
      const totalPax = billAllocs.reduce((s, bid) => s + (paxByBooking[bid] || 0), 0);
      const myPax = paxByBooking[id] || 0;
      const rule = a.bills?.allocation_rule || "booking";
      const billAmt = Number(a.bills?.amount || 0);
      if (a.bills?.status === "completed") {
        if (rule === "pax" && totalPax > 0) {
          totalCost += billAmt * (myPax / totalPax);
        } else {
          totalCost += billAmt / totalCount;
        }
      }
      if (a.bills?.type === "Reimbursement" && a.bills?.status === "completed") {
        hasCompletedReimbursement = true;
      }
    });
    setCostPHP(Math.round(totalCost * 100) / 100);
    setReimbursementCompleted(hasCompletedReimbursement);
  }

  async function updateExchangeRate(rate: number) {
    const rounded = Math.round(rate * 10000) / 10000;
    setExchangeRate(rounded);
    await supabase.from("bookings").update({ exchange_rate: rounded }).eq("id", id);
  }

  async function handleStatusChange(newStatus: string) {
    if (!booking) return;

    if (newStatus === "completed" || newStatus === "cancelled") {
      const { data: folioLines } = await supabase
        .from("folio_lines")
        .select("type, amount, status")
        .eq("booking_id", id);

      if (folioLines) {
        const hasOnHold = folioLines.some(
          (l) => (l.type === "payment" || l.type === "refund") && l.status === "on_hold"
        );
        if (hasOnHold) {
          toast.error(`Cannot ${newStatus}: there are on-hold payments. Please confirm all payments first.`);
          return;
        }
        const totalRevenue = folioLines
          .filter((l) => l.type === "revenue" && l.status === "posted")
          .reduce((sum, l) => sum + Number(l.amount), 0);
        const totalSR = folioLines
          .filter((l) => (l.type === "payment" || l.type === "refund") && l.status === "posted")
          .reduce((sum, l) => sum + Number(l.amount), 0);
        if (totalRevenue <= 0) {
          toast.error("Cannot proceed: total revenue is zero or negative. Please check your revenue and discount entries.");
          return;
        }
        const balance = Math.round((totalRevenue - totalSR) * 100) / 100;
        if (balance !== 0) {
          toast.error(`Cannot ${newStatus}: balance is ${balance.toLocaleString()} (Revenue ${totalRevenue.toLocaleString()} − Remittance ${totalSR.toLocaleString()}). Please resolve before proceeding.`);
          return;
        }
      }
    }

    const prevStatus = booking.status;
    const { error } = await supabase.from("bookings").update({ status: newStatus }).eq("id", id);
    if (error) { toast.error(error.message); return; }
    setBooking({ ...booking, status: newStatus });

    // Completed / Cancelled → create GL entry for revenue recognition (Situation A: individual)
    if (newStatus === "completed" || newStatus === "cancelled") {
      erpProgress.start([
        "Building revenue recognition GL",
        "Syncing to Acumatica ERP",
      ]);
      // 這段原本沒接例外, 而且 ERP 失敗時 booking 狀態已經改掉不會還原 —
      // 結果是 ERP 裡沒有收入認列傳票, 但 booking 顯示 Completed.
      try {
        await pushRevenueRecognition(newStatus, prevStatus);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        await rollbackBookingStatus(prevStatus);
        erpProgress.fail(`ERP sync failed: ${msg}`);
      }
    }
  }

  // ERP 過帳失敗時把 booking 狀態改回去, 否則列表顯示 Completed 但 ERP 裡沒有對應傳票.
  // 註: 已建立的 gl_entries 留著不動 (status 仍是 pending = 尚未進 ERP), 重試會另開一筆.
  async function rollbackBookingStatus(prevStatus: string) {
    const { error } = await supabase.from("bookings").update({ status: prevStatus }).eq("id", id);
    if (error) {
      toast.error(`Rollback failed: ${error.message} — please fix booking status manually`);
      return;
    }
    setBooking((b) => (b ? { ...b, status: prevStatus } : b));
  }

  async function pushRevenueRecognition(newStatus: string, prevStatus: string) {
    if (!booking) return;

    const { data: revTx } = await supabase
      .from("transaction_codes")
      .select("debit_account, debit_subaccount, credit_account, credit_subaccount")
      .eq("type", "revenue")
      .limit(1)
      .maybeSingle();

    // Posted payments/refunds for this booking
    const { data: payments } = await supabase
      .from("folio_lines")
      .select("id, amount, payment_date, created_at, type, transaction_codes(name)")
      .eq("booking_id", id)
      .in("type", ["payment", "refund"])
      .eq("status", "posted");

    // folio_line_ids already used in a previous revenue GL for this booking
    const { data: prevEntries } = await supabase
      .from("gl_entries")
      .select("id")
      .like("description", `%${booking.booking_number}%Revenue%`);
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

    if (bookingDelta <= 0) {
      erpProgress.success(`${newStatus} (revenue already recognized)`);
      return;
    }

    // GL 日期用行程結束日 (End Date), 不是付款日也不是操作日.
    // 跟對帳 > Revenue Recognition 的批次確認同一套規則, 兩邊不能給出不同日期.
    // (匯款過帳那條維持用付款日, 那是不同性質的傳票)
    const latestDate = booking.end_date;
    const description = `${booking.booking_number} Revenue`;

    type GlLine = { gl_id?: string; branch: string; account: string; sub_account: string; debit_amount: number | null; credit_amount: number | null; transaction_desc: string; folio_line_id?: string };
    const glLines: GlLine[] = [];
    // For each posted payment/refund:
    //   payment (positive amount) → Dr 20500 amount  (clear advance liability)
    //   refund (negative amount)  → Cr 20500 |amount| (re-create advance liability)
    for (const p of newPayments) {
      const payDate = p.payment_date || p.created_at.slice(0, 10);
      const amt = Number(p.amount);
      const isRefund = amt < 0;
      glLines.push({
        branch: "ENGO",
        account: revTx?.debit_account || "20500",
        sub_account: revTx?.debit_subaccount || "000-000-000",
        debit_amount: isRefund ? null : amt,
        credit_amount: isRefund ? Math.abs(amt) : null,
        transaction_desc: `${booking.booking_number} ${payDate} ${p.transaction_codes?.name || ""}`.trim(),
        folio_line_id: p.id,
      });
    }
    // Cr 40120 — single line for this booking (net revenue)
    glLines.push({
      branch: "ENGO",
      account: revTx?.credit_account || "40120",
      sub_account: revTx?.credit_subaccount || "000-000-000",
      debit_amount: null,
      credit_amount: bookingDelta,
      transaction_desc: description,
    });

    const { data: glData } = await supabase
      .from("gl_entries")
      .insert({ module: "GL", branch: "ENGO", date: latestDate, description, approval_type: "General", source: "individual", status: "pending" })
      .select("id")
      .single();

    if (glData) {
      const glLinesWithId = glLines.map((l) => ({ ...l, gl_id: glData.id }));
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
      if (erpData.success && erpData.batchNbr) {
        // 收入認列的傳票號碼存兩份:
        //   bookings.revenue_erp_ref_nbr — 這個 booking 認列到哪張傳票, 給 Booking 頁和對帳表讀
        //   gl_entries.erp_batch_nbr     — 傳票自己的號碼
        // 兩者都是這次才開始存的 — 之前推完 ERP 就把 batchNbr 丟掉了.
        const [{ error: bkNbrError }, { error: glNbrError }] = await Promise.all([
          supabase.from("bookings").update({ revenue_erp_ref_nbr: erpData.batchNbr }).eq("id", id),
          supabase.from("gl_entries").update({ erp_batch_nbr: erpData.batchNbr }).eq("id", glData.id),
        ]);
        const nbrError = bkNbrError ?? glNbrError;
        // 寫不進去不影響 ERP (傳票已經建好了), 但畫面上看不到號碼, 所以要講出來
        if (nbrError) toast.warning(`Posted to ERP (${erpData.batchNbr}) but could not save the voucher number: ${nbrError.message}`);
        else setBooking((b) => (b ? { ...b, revenue_erp_ref_nbr: erpData.batchNbr } : b));
      }
      if (!erpData.success) {
        await rollbackBookingStatus(prevStatus);
        erpProgress.fail(`ERP sync failed: ${erpData.error}`);
      } else if (erpData.releaseError) {
        // 傳票有進 ERP 但還在 Hold — 不回滾 (回滾會讓人重試而產生第二張傳票), 只提示
        erpProgress.warn(`${newStatus} — GL ${erpData.batchNbr} created but still ON HOLD in Acumatica — ${erpData.releaseError}`);
      } else {
        erpProgress.success(`${newStatus}${erpData.batchNbr ? ` — GL ${erpData.batchNbr}` : ""}`);
      }
    } else {
      await rollbackBookingStatus(prevStatus);
      erpProgress.fail("GL creation failed");
    }
  }

  // 開啟 Invoice / Confirmation 選人 Dialog: 撈所有客人,預設選前 4 人
  async function openDocDialog(type: "invoice" | "confirmation") {
    if (!booking) return;
    const { data, error } = await supabase
      .from("guests")
      .select("id, name_en, name_zh, is_cancelled")
      .eq("booking_id", booking.id)
      .order("created_at");
    if (error) { toast.error(error.message); return; }
    const active = (data || []).filter((g) => !g.is_cancelled && g.name_en);
    setDocType(type);
    setInvoiceGuests(active);
    setSelectedGuestIds(new Set(active.slice(0, 4).map((g) => g.id)));
    setDocDialogOpen(true);
  }

  function toggleGuestSelection(id: string) {
    setSelectedGuestIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        if (next.size >= 4) return prev;  // 上限 4 人,超過直接擋掉勾選
        next.add(id);
      }
      return next;
    });
  }

  function generateDoc() {
    if (!booking) return;
    const ids = Array.from(selectedGuestIds);
    const base = `/api/${docType}/${booking.id}`;
    const url = ids.length === invoiceGuests.length
      ? base                                // 全選 = 不加 query (URL 乾淨)
      : `${base}?guests=${ids.join(",")}`;
    window.open(url, "_blank");
    setDocDialogOpen(false);
  }

  async function handleDelete() {
    if (!can(role, "booking.delete")) return;
    setDeleting(true);
    const { error } = await supabase.from("bookings").delete().eq("id", id);
    if (error) {
      toast.error(error.message);
      setDeleting(false);
    } else {
      toast.success("Booking deleted");
      router.replace("/bookings");
    }
  }

  if (loading) {
    return <div className="p-8 text-center text-muted-foreground">Loading...</div>;
  }

  return (
    <div className="space-y-5 overflow-x-hidden">
      {erpProgress.dialog}
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 md:gap-3">
          {from === "group" && booking?.group_id && booking.groups ? (
            <a href={`/groups/${booking.group_id}`} className="text-sm text-[#6b7280] hover:text-[#111827]">
              &larr; Group {booking.groups.group_number}
            </a>
          ) : (
            <a href="/bookings" className="text-sm text-[#6b7280] hover:text-[#111827]">
              &larr; Bookings
            </a>
          )}
          <span className="text-[#e5e7eb]">/</span>
          <div className="flex flex-col">
            <h1 className="text-lg font-semibold text-[#111827]">
              {isNew ? "New Booking" : booking?.booking_number}
            </h1>
            {!isNew && booking?.updated_at && (() => {
              const editor = nameOf(booking.updated_by);
              return (
                <span className="text-[10px] text-[#9ca3af]" title={formatDateTime(booking.updated_at)}>
                  Last updated {formatDateTime(booking.updated_at)}
                  {editor ? ` by ${editor}` : ""}
                </span>
              );
            })()}
          </div>
          {booking && (() => {
            const today = new Date().toISOString().slice(0, 10);
            const st = booking.status;
            const displayStatus =
              st === "draft" ? "draft" :
              st === "quoted" ? "quoted" :
              st === "completed" ? "completed" :
              st === "cancelled" ? "cancelled" :
              today >= booking.start_date ? "ongoing" : "open";
            const badgeClass =
              displayStatus === "draft"     ? "bg-gray-100 text-gray-600 hover:bg-gray-200 border-transparent" :
              displayStatus === "quoted"    ? "bg-purple-100 text-purple-700 hover:bg-purple-200 border-transparent" :
              displayStatus === "completed" ? "bg-green-100 text-green-700 hover:bg-green-200 border-transparent" :
              displayStatus === "cancelled" ? "bg-red-100 text-red-600 hover:bg-red-200 border-transparent" :
              displayStatus === "ongoing"   ? "bg-amber-100 text-amber-700 hover:bg-amber-200 border-transparent" :
              "bg-[#74a2b4] text-white hover:bg-[#628d9e] border-transparent";
            return (
              <DropdownMenu>
                <DropdownMenuTrigger className="flex items-center gap-1 rounded-full focus:outline-none">
                  <Badge variant="secondary" className={badgeClass}>
                    {displayStatus.charAt(0).toUpperCase() + displayStatus.slice(1)}
                    <ChevronDown className="ml-1 h-3 w-3 opacity-60" />
                  </Badge>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-44">
                  {st === "draft" && (
                    <DropdownMenuItem onClick={() => handleStatusChange("open")} className="text-[#74a2b4]">
                      ✓ 確認接單 (open)
                    </DropdownMenuItem>
                  )}
                  {st !== "completed" && st !== "cancelled" && (
                    <DropdownMenuItem onClick={() => handleStatusChange("completed")}>
                      ✓ completed
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={() => handleStatusChange("cancelled")} className={st === "cancelled" ? "font-semibold" : "text-red-500"}>
                    ✕ cancelled
                  </DropdownMenuItem>
                  {(st === "completed" || st === "cancelled") && (
                    <DropdownMenuItem onClick={() => handleStatusChange("open")} className="text-[#6b7280]">
                      ↩ revert to open
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            );
          })()}
          {booking && booking.status !== "cancelled" && !(booking.is_custom && booking.custom_type === "day_tour") && (() => {
            const noRooms = booking.hotel_reservations?.length === 0;
            const validFlights = (booking.flights || []).filter((f) => f.flight_time).length;
            const noFlightTime = validFlights < 2;
            const roomCapacity = (booking.hotel_reservations || []).reduce((sum, r) => {
              const d = r.reservation_data || {};
              return sum + (Number(d.adults) || 0) + (Number(d.children) || 0);
            }, 0);
            const activeGuests = (booking.guests || []).filter((g) => !g.is_cancelled).length;
            const capacityShort = roomCapacity > 0 && activeGuests > 0 && roomCapacity < activeGuests;
            return (
              <>
                {noRooms && (
                  <Badge
                    variant="secondary"
                    className="gap-1 bg-orange-100 text-orange-700 hover:bg-orange-200 border-transparent"
                    title="No hotel reservation yet — add one in the Hotel section"
                  >
                    <Hotel className="h-3 w-3" strokeWidth={2.25} /> No rooms
                  </Badge>
                )}
                {noFlightTime && (
                  <Badge
                    variant="secondary"
                    className="gap-1 bg-orange-100 text-orange-700 hover:bg-orange-200 border-transparent"
                    title="Flight time missing — need pickup + dropoff with times"
                  >
                    <Plane className="h-3 w-3" strokeWidth={2.25} /> No flight time
                  </Badge>
                )}
                {capacityShort && (
                  <Badge
                    variant="secondary"
                    className="bg-red-100 text-red-700 hover:bg-red-200 border-transparent"
                    title={`房間總共可住 ${roomCapacity} 人, 但客人有 ${activeGuests} 位`}
                  >
                    ⚠ Rooms {roomCapacity} &lt; Guests {activeGuests}
                  </Badge>
                )}
              </>
            );
          })()}
          {!isNew && booking && (
            <Badge variant="secondary" className={
              reimbursementCompleted
                ? "bg-green-100 text-green-700 border-transparent"
                : "bg-[#e3dced] text-[#4b5563] border-transparent"
            }>
              {reimbursementCompleted ? "Reimbursement: Completed" : "Reimbursement: Not yet"}
            </Badge>
          )}
        </div>
        {!isNew && booking && (
          <div className="flex flex-wrap items-center gap-2">
            <LineBindButton
              bookingId={booking.id}
              lineUserId={booking.line_user_id}
              representativeName={booking.representative_name}
              representativeContact={booking.representative_contact}
              canEdit={can(role, "booking.bind")}
              onBound={(lineUserId) => setBooking({ ...booking, line_user_id: lineUserId })}
            />
            <button
              type="button"
              onClick={() => openDocDialog("invoice")}
              className="flex items-center gap-1.5 rounded-md border border-[#e5e7eb] px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#f3f4f6] transition-colors"
            >
              <FileText className="h-3.5 w-3.5 text-[#74a2b4]" />
              Invoice
            </button>
            <button
              type="button"
              onClick={() => openDocDialog("confirmation")}
              className="flex items-center gap-1.5 rounded-md border border-[#e5e7eb] px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#f3f4f6] transition-colors"
            >
              <CalendarCheck className="h-3.5 w-3.5 text-[#74a2b4]" />
              Confirmation
            </button>
            {can(role, "booking.delete") && (
              <Button
                variant="ghost"
                size="sm"
                className="text-red-400 hover:text-red-600 hover:bg-red-50"
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        )}
      </div>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete {booking?.booking_number}?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">This action cannot be undone.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Invoice / Confirmation recipient picker */}
      <Dialog open={docDialogOpen} onOpenChange={setDocDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{docType === "invoice" ? "Invoice" : "Confirmation"} Recipients</DialogTitle>
          </DialogHeader>
          {invoiceGuests.length === 0 ? (
            <p className="text-sm text-muted-foreground">No guests in this booking</p>
          ) : (
            <>
              <div className="flex items-center justify-between text-xs text-[#6b7280] pb-1">
                <span>Select up to 4 guests · {selectedGuestIds.size}/4</span>
                <button
                  type="button"
                  onClick={() => setSelectedGuestIds(new Set())}
                  className="text-[#74a2b4] hover:underline"
                >
                  Clear
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto space-y-1 border border-[#e5e7eb] rounded-md p-2">
                {invoiceGuests.map((g) => {
                  const isSelected = selectedGuestIds.has(g.id);
                  const isFull = selectedGuestIds.size >= 4;
                  const disabled = !isSelected && isFull;
                  return (
                    <label
                      key={g.id}
                      className={`flex items-center gap-2 px-2 py-1.5 rounded text-sm ${
                        disabled
                          ? "opacity-40 cursor-not-allowed"
                          : "hover:bg-[#f9fafb] cursor-pointer"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleGuestSelection(g.id)}
                        disabled={disabled}
                        className="h-4 w-4 accent-[#74a2b4]"
                      />
                      <span className="font-medium">{g.name_en}</span>
                      {g.name_zh && <span className="text-[#6b7280]">{g.name_zh}</span>}
                    </label>
                  );
                })}
              </div>
            </>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDocDialogOpen(false)}>Cancel</Button>
            <Button
              onClick={generateDoc}
              disabled={selectedGuestIds.size === 0}
              className="bg-[#74a2b4] hover:bg-[#628d9e] text-white"
            >
              Generate {docType === "invoice" ? "Invoice" : "Confirmation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Header (editable fields) */}
      <BookingHeader
        booking={booking}
        isNew={isNew}
        onSaved={(updated) => {
          if (isNew) {
            // Navigate to the new booking page so tabs render correctly
            router.replace(`/bookings/${updated.id}`);
          } else {
            setBooking(updated);
          }
        }}
      />

      {/* Cost Summary */}
      {!isNew && booking && (() => {
        const costTWD = exchangeRate > 0 ? Math.round((costPHP / exchangeRate) * 100) / 100 : 0;
        const grossProfit = Math.round((revenueTWD - costTWD) * 100) / 100;
        return (
          <div className="flex flex-wrap items-center gap-6 rounded-xl border border-[#e5e7eb] bg-white px-5 py-3 shadow-sm shadow-black/[0.03]">
            <div>
              <div className="text-[11px] font-medium uppercase text-[#9ca3af]">Revenue (TWD)</div>
              <div className="text-lg font-semibold text-[#111827] text-center">{revenueTWD.toLocaleString()}</div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase text-[#9ca3af]">Cost (PHP)</div>
              <div className="text-lg font-semibold text-[#111827] text-center">{costPHP.toLocaleString()}</div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase text-[#9ca3af]">Exchange Rate</div>
              <input
                type="number"
                step="0.0001"
                min="0.0001"
                value={exchangeRate}
                onChange={(e) => setExchangeRate(Number(e.target.value))}
                onBlur={(e) => updateExchangeRate(Number(e.target.value) || 1.94)}
                className="w-24 rounded border border-[#e5e7eb] px-2 py-1 text-lg font-semibold text-[#111827] text-center"
              />
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase text-[#9ca3af]">Cost (TWD)</div>
              <div className="text-lg font-semibold text-[#111827] text-center">{costTWD.toLocaleString()}</div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase text-[#9ca3af]">Gross Profit (TWD)</div>
              <div className={`text-lg font-semibold text-center ${grossProfit >= 0 ? "text-green-600" : "text-red-600"}`}>
                {grossProfit.toLocaleString()}
              </div>
            </div>
          </div>
        );
      })()}

      {/* HTT 出海訂單區塊 (status badge or push button) */}
      {!isNew && booking && (
        <HttSection booking={booking} />
      )}

      {/* Tabs — only show after booking is saved */}
      {!isNew && booking && (
        <Tabs defaultValue="orders" className="space-y-4">
          <TabsList>
            <TabsTrigger value="orders" className="flex items-center gap-1.5">
              <Package className="h-3.5 w-3.5" />Orders
            </TabsTrigger>
            <TabsTrigger value="quotation" className="flex items-center gap-1.5">
              <ClipboardList className="h-3.5 w-3.5" />Itinerary
            </TabsTrigger>
            <TabsTrigger value="folio" className="flex items-center gap-1.5">
              <Receipt className="h-3.5 w-3.5" />Folio
            </TabsTrigger>
            <TabsTrigger value="cost" className="flex items-center gap-1.5">
              <Wallet className="h-3.5 w-3.5" />Cost
            </TabsTrigger>
          </TabsList>
          <TabsContent value="orders">
            <OrdersTab booking={booking} onRefresh={fetchBooking} />
          </TabsContent>
          <TabsContent value="quotation">
            <QuotationTab booking={booking} />
          </TabsContent>
          <TabsContent value="folio">
            <FolioTab booking={booking} onRefresh={fetchBooking} />
          </TabsContent>
          <TabsContent value="cost">
            <CostTab booking={booking} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
