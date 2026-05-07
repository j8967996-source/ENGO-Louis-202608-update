"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DatePicker } from "@/components/ui/date-picker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { useRole } from "@/components/role-provider";
import { can, canAccessPath } from "@/lib/permissions";

const PAGE_SIZE = 50;

interface Booking {
  id: string;
  booking_number: string;
  start_date: string;
  end_date: string;
  representative_name: string;
  representative_contact: string | null;
  status: string;
  is_custom: boolean | null;
  custom_type: string | null;
  tour_types: { code: string; name: string } | null;
  groups: { group_number: string } | null;
  booking_guides: { role: string; guides: { name: string } }[];
  hotel_reservations: { id: string }[];
  flights: { id: string; flight_time: string | null }[];
}

export default function BookingsListPage() {
  const role = useRole();
  const router = useRouter();
  const supabase = createClient();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [paxByBooking, setPaxByBooking] = useState<Record<string, number>>({});
  const [reimbursedSet, setReimbursedSet] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [reimbursementFilter, setReimbursementFilter] = useState("all");
  const [httFilter, setHttFilter] = useState("all");  // all / pushed / not_pushed / draft
  // 每張 booking 的 HTT push 狀態 (從 htt_pushes 算): { hasPushed, hasDraft, lastNumber }
  const [httByBooking, setHttByBooking] = useState<
    Record<string, { hasPushed: boolean; hasDraft: boolean; lastNumber: string | null; lastPushedAt: string | null }>
  >({});
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    fetchBookings();
  }, []);

  // Cmd+K / Ctrl+K 聚焦搜尋
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 篩選 + 搜尋
  const today = new Date().toISOString().slice(0, 10);
  const filtered = useMemo(() => {
    return bookings.filter((b) => {
      const displayStatus =
        b.status === "completed" || b.status === "cancelled" ? b.status :
        today >= b.start_date ? "ongoing" : "open";

      if (statusFilter !== "all" && displayStatus !== statusFilter) return false;

      const reimbursed = reimbursedSet.has(b.id);
      if (reimbursementFilter === "completed" && !reimbursed) return false;
      if (reimbursementFilter === "not_yet" && reimbursed) return false;

      // HTT 推送狀態篩選 (主管監察用)
      const httState = httByBooking[b.id];
      const httPushed = !!httState?.hasPushed;
      if (httFilter === "pushed" && !httPushed) return false;
      if (httFilter === "not_pushed" && httPushed) return false;

      if (startDate && b.end_date < startDate) return false;
      if (endDate && b.end_date > endDate) return false;

      if (search) {
        const q = search.toLowerCase();
        const guideNames = b.booking_guides?.filter((g) => g.role === "guide").map((g) => g.guides?.name).join(" ") || "";
        const haystack = [
          b.booking_number,
          b.representative_name,
          b.representative_contact,
          b.tour_types?.code,
          b.tour_types?.name,
          b.groups?.group_number,
          guideNames,
        ].join(" ").toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [bookings, search, statusFilter, reimbursementFilter, startDate, endDate, reimbursedSet, today]);

  // 搜尋條件改變時 reset page
  useEffect(() => { setPage(0); }, [search, statusFilter, reimbursementFilter, startDate, endDate]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pagedBookings = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  async function fetchBookings() {
    setLoading(true);
    const { data, error } = await supabase
      .from("bookings")
      .select(
        "id, booking_number, start_date, end_date, representative_name, representative_contact, status, is_custom, custom_type, tour_types(code, name), groups(group_number), booking_guides(role, guides(name)), hotel_reservations(id), flights(id, flight_time)"
      )
      .order("booking_number", { ascending: false });
    if (error) { toast.error(error.message); }
    else {
      const sorted = (data || []).slice().sort((a: any, b: any) => {
        const aComp = a.status === "completed" ? 1 : 0;
        const bComp = b.status === "completed" ? 1 : 0;
        if (aComp !== bComp) return aComp - bComp;
        return b.booking_number.localeCompare(a.booking_number);
      });
      setBookings(sorted as unknown as Booking[]);

      const { data: guests } = await supabase
        .from("guests")
        .select("booking_id")
        .eq("is_cancelled", false);
      const counts: Record<string, number> = {};
      (guests || []).forEach((g: any) => {
        counts[g.booking_id] = (counts[g.booking_id] || 0) + 1;
      });
      setPaxByBooking(counts);

      // Reimbursement status: any completed Reimbursement-type bill allocated to the booking
      const { data: allocs } = await supabase
        .from("bill_allocations")
        .select("booking_id, bills!inner(type, status)")
        .eq("bills.type", "Reimbursement")
        .eq("bills.status", "completed");
      const rset = new Set<string>();
      (allocs || []).forEach((a: any) => rset.add(a.booking_id));
      setReimbursedSet(rset);

      // 撈 htt_pushes 算每張 booking 的推送狀態 (只看 booking-level pushes; group push 不影響此列表)
      const ids = sorted.map((b: any) => b.id);
      if (ids.length > 0) {
        const { data: pushes } = await supabase
          .from("htt_pushes")
          .select("booking_id, status, htt_booking_number, pushed_at")
          .in("booking_id", ids);
        const map: Record<string, { hasPushed: boolean; hasDraft: boolean; lastNumber: string | null; lastPushedAt: string | null }> = {};
        (pushes || []).forEach((p: any) => {
          if (!p.booking_id) return;
          if (!map[p.booking_id]) map[p.booking_id] = { hasPushed: false, hasDraft: false, lastNumber: null, lastPushedAt: null };
          const cur = map[p.booking_id];
          // pushed_partial: HTT 端有 booking, 列表 filter 上算「pushed」 (細節在詳情頁的 partial 警告 row)
          if (p.status === "pushed" || p.status === "pushed_partial") {
            cur.hasPushed = true;
            if (p.htt_booking_number) cur.lastNumber = p.htt_booking_number;
            if (p.pushed_at && (!cur.lastPushedAt || p.pushed_at > cur.lastPushedAt)) cur.lastPushedAt = p.pushed_at;
          } else if (p.status === "draft" || p.status === "pushing") {
            // pushing 是 transient race-lock, 算還沒 pushed (filter 上跟 draft 一樣)
            cur.hasDraft = true;
          }
        });
        setHttByBooking(map);
      }
    }
    setLoading(false);
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function gotoNewReimbursement() {
    if (selected.size === 0) {
      router.push("/bills/new?type=Reimbursement");
      return;
    }
    const ids = [...selected].join(",");
    router.push(`/bills/new?type=Reimbursement&bookings=${ids}`);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-[#111827]">Bookings</h1>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Input
              ref={searchInputRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜尋訂單 / 客戶 / 團 (⌘K)"
              className="h-9 w-[220px] md:w-[280px] pr-12"
            />
            <kbd className="absolute right-2 top-1/2 -translate-y-1/2 rounded border border-[#e5e7eb] bg-[#f9fafb] px-1.5 py-0.5 text-[10px] text-[#9ca3af] pointer-events-none">⌘K</kbd>
          </div>
          {canAccessPath(role, "/bills") && (
            <button
              onClick={gotoNewReimbursement}
              className="rounded-lg border border-purple-300 bg-white px-4 py-2 text-sm font-medium text-purple-700 hover:bg-purple-50 transition-colors"
            >
              + Reimbursement{selected.size > 0 ? ` (${selected.size})` : ""}
            </button>
          )}
          {can(role, "booking.create") && (
            <a
              href="/bookings/new"
              className="rounded-lg bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#628d9e]"
            >
              + New
            </a>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Start Date</Label>
          <DatePicker value={startDate} onChange={setStartDate} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">End Date</Label>
          <DatePicker value={endDate} onChange={setEndDate} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Status</Label>
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v ?? "all")}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="open">Open</SelectItem>
              <SelectItem value="ongoing">Ongoing</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="cancelled">Cancelled</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Reimbursement</Label>
          <Select value={reimbursementFilter} onValueChange={(v) => setReimbursementFilter(v ?? "all")}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="not_yet">Not yet</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">HTT Tour</Label>
          <Select value={httFilter} onValueChange={(v) => setHttFilter(v ?? "all")}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="not_pushed">Not pushed</SelectItem>
              <SelectItem value="pushed">Pushed</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8"></TableHead>
              <TableHead>Booking #</TableHead>
              <TableHead>Period</TableHead>
              <TableHead>Rep / Contact</TableHead>
              <TableHead>Tour Type</TableHead>
              <TableHead>Group</TableHead>
              <TableHead>Pax</TableHead>
              <TableHead>Guide</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Reimbursement</TableHead>
              <TableHead>HTT</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              [...Array(8)].map((_, i) => (
                <TableRow key={`skel-${i}`}>
                  {[...Array(7)].map((__, j) => (
                    <TableCell key={j}><Skeleton className="h-4 w-full max-w-[120px]" /></TableCell>
                  ))}
                </TableRow>
              ))
            ) : pagedBookings.length === 0 ? (
              <TableRow>
                <TableCell colSpan={11} className="text-center text-muted-foreground">
                  {search.trim() ? `No bookings match "${search}"` : "No bookings found"}
                </TableCell>
              </TableRow>
            ) : (
              pagedBookings.map((b) => {
                const isPrivate = !b.groups;
                return (
                <TableRow key={b.id} className={`cursor-pointer ${isPrivate ? "bg-amber-50 hover:bg-amber-100/70" : "hover:bg-[#f9fafb]"}`}>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selected.has(b.id)}
                      onChange={() => toggleSelect(b.id)}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <a href={`/bookings/${b.id}`} className="font-medium text-[#74a2b4] hover:underline">
                        {b.booking_number}
                      </a>
                      {(() => {
                        if (b.status === "cancelled") return null;
                        const isDayTour = b.is_custom && b.custom_type === "day_tour";
                        if (isDayTour) return null;   // Day tour 兩個警示都不需要
                        const noRoom = b.hotel_reservations?.length === 0;
                        const noFlight = (b.flights || []).filter((f) => f.flight_time).length < 2;
                        if (!noRoom && !noFlight) return null;
                        // 顏色分流: 兩個都缺 = 紅, 只缺房 = 黃, 只缺飛機 = 橘 (一眼分辨缺哪個)
                        let color: string;
                        let title: string;
                        if (noRoom && noFlight) {
                          color = "bg-red-100 text-red-700";
                          title = "No rooms · Flight time missing";
                        } else if (noRoom) {
                          color = "bg-yellow-100 text-yellow-700";
                          title = "No rooms";
                        } else {
                          color = "bg-orange-100 text-orange-700";
                          title = "Flight time missing";
                        }
                        return (
                          <span
                            title={title}
                            className={`inline-flex h-4 w-4 items-center justify-center rounded-full ${color}`}
                          >
                            <AlertTriangle className="h-2.5 w-2.5" strokeWidth={2.5} />
                          </span>
                        );
                      })()}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm">
                    {b.start_date} ~ {b.end_date}
                  </TableCell>
                  <TableCell>
                    {b.representative_contact && (
                      <div>{b.representative_contact}</div>
                    )}
                    <div className="text-xs text-[#9ca3af]">{b.representative_name}</div>
                  </TableCell>
                  <TableCell>{b.tour_types?.code || "-"}</TableCell>
                  <TableCell>
                    {b.groups ? (
                      <Badge variant="outline">{b.groups.group_number}</Badge>
                    ) : (
                      "-"
                    )}
                  </TableCell>
                  <TableCell className="text-sm">{paxByBooking[b.id] ?? 0}</TableCell>
                  <TableCell>
                    {b.booking_guides
                      ?.filter((g) => g.role === "guide")
                      .map((g) => g.guides?.name)
                      .join(", ") || "-"}
                  </TableCell>
                  <TableCell>
                    {(() => {
                      const isManual = b.status === "completed" || b.status === "cancelled";
                      const displayStatus = isManual
                        ? b.status
                        : today >= b.start_date ? "ongoing" : "open";
                      const badgeClass =
                        displayStatus === "completed" ? "bg-green-100 text-green-700 border-transparent" :
                        displayStatus === "cancelled"  ? "bg-red-100 text-red-600 border-transparent" :
                        displayStatus === "ongoing"    ? "bg-amber-100 text-amber-700 border-transparent" :
                        "bg-[#74a2b4] text-white border-transparent";
                      return <Badge variant="secondary" className={badgeClass}>{displayStatus.charAt(0).toUpperCase() + displayStatus.slice(1)}</Badge>;
                    })()}
                  </TableCell>
                  <TableCell>
                    {(() => {
                      const completed = reimbursedSet.has(b.id);
                      return (
                        <Badge variant="secondary" className={
                          completed
                            ? "bg-green-100 text-green-700 border-transparent"
                            : "bg-red-100 text-red-600 border-transparent"
                        }>
                          {completed ? "Completed" : "Not yet"}
                        </Badge>
                      );
                    })()}
                  </TableCell>
                  <TableCell>
                    {(() => {
                      const s = httByBooking[b.id];
                      if (s?.hasPushed) {
                        return (
                          <Badge
                            variant="secondary"
                            className="bg-emerald-100 text-emerald-700 border-transparent font-mono text-[10px]"
                            title={s.lastPushedAt ? `Pushed at ${s.lastPushedAt}` : undefined}
                          >
                            ✓ {s.lastNumber || "Pushed"}
                          </Badge>
                        );
                      }
                      if (s?.hasDraft) {
                        return (
                          <Badge variant="secondary" className="bg-amber-100 text-amber-700 border-transparent text-[10px]">
                            📝 Draft
                          </Badge>
                        );
                      }
                      return (
                        <Badge variant="secondary" className="bg-gray-100 text-gray-500 border-transparent">
                          Not pushed
                        </Badge>
                      );
                    })()}
                  </TableCell>
                </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* 分頁 */}
      {!loading && filtered.length > PAGE_SIZE && (
        <div className="flex items-center justify-between text-sm text-[#6b7280]">
          <span>
            {page * PAGE_SIZE + 1}-{Math.min((page + 1) * PAGE_SIZE, filtered.length)} / {filtered.length}
            {search.trim() ? ` (符合 "${search}")` : ""}
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              className="rounded-md border border-[#e5e7eb] px-3 py-1 text-sm hover:bg-[#f3f4f6] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              ← Prev
            </button>
            <span className="px-2 text-xs text-[#9ca3af]">
              {page + 1} / {totalPages}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={page >= totalPages - 1}
              className="rounded-md border border-[#e5e7eb] px-3 py-1 text-sm hover:bg-[#f3f4f6] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
