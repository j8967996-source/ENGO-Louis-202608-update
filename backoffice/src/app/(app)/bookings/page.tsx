"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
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
  const supabase = createClient();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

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

  // 搜尋: 比對 booking_number / representative_name / representative_contact / tour_type code
  const filtered = useMemo(() => {
    if (!search.trim()) return bookings;
    const q = search.toLowerCase();
    return bookings.filter((b) =>
      b.booking_number.toLowerCase().includes(q) ||
      b.representative_name?.toLowerCase().includes(q) ||
      b.representative_contact?.toLowerCase().includes(q) ||
      b.tour_types?.code?.toLowerCase().includes(q) ||
      b.groups?.group_number?.toLowerCase().includes(q)
    );
  }, [bookings, search]);

  // 搜尋條件改變時 reset page
  useEffect(() => { setPage(0); }, [search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pagedBookings = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  async function fetchBookings() {
    setLoading(true);
    const { data, error } = await supabase
      .from("bookings")
      .select(
        "id, booking_number, start_date, end_date, representative_name, representative_contact, status, is_custom, custom_type, tour_types(code, name), groups(group_number), booking_guides(role, guides(name)), hotel_reservations(id), flights(id, flight_time)"
      )
      .order("start_date", { ascending: true })
      .order("booking_number", { ascending: true });
    if (error) { toast.error(error.message); }
    else {
      const sorted = (data || []).slice().sort((a: any, b: any) => {
        const aComp = a.status === "completed" ? 1 : 0;
        const bComp = b.status === "completed" ? 1 : 0;
        if (aComp !== bComp) return aComp - bComp;
        if (a.start_date !== b.start_date) return a.start_date.localeCompare(b.start_date);
        return a.booking_number.localeCompare(b.booking_number);
      });
      setBookings(sorted as unknown as Booking[]);
    }
    setLoading(false);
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
          <a
            href="/bookings/new"
            className="rounded-lg bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#628d9e]"
          >
            + New
          </a>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Booking #</TableHead>
              <TableHead>Period</TableHead>
              <TableHead>Rep / Contact</TableHead>
              <TableHead>Tour Type</TableHead>
              <TableHead>Group</TableHead>
              <TableHead>Guide</TableHead>
              <TableHead>Status</TableHead>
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
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  {search.trim() ? `No bookings match "${search}"` : "No bookings found"}
                </TableCell>
              </TableRow>
            ) : (
              pagedBookings.map((b) => {
                const isPrivate = !b.groups;
                return (
                <TableRow key={b.id} className={`cursor-pointer ${isPrivate ? "bg-amber-50 hover:bg-amber-100/70" : "hover:bg-[#f9fafb]"}`}>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <a href={`/bookings/${b.id}`} className="font-medium text-[#74a2b4] hover:underline">
                        {b.booking_number}
                      </a>
                      {(() => {
                        if (b.status === "cancelled") return null;
                        const isDayTour = b.is_custom && b.custom_type === "day_tour";
                        if (isDayTour) return null;   // Day tour 兩個警示都不需要
                        const issues: string[] = [];
                        if (b.hotel_reservations?.length === 0) issues.push("No rooms");
                        const validFlights = (b.flights || []).filter((f) => f.flight_time).length;
                        if (validFlights < 2) issues.push("Flight time missing");
                        if (issues.length === 0) return null;
                        return (
                          <span
                            title={issues.join(" · ")}
                            className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-100 px-1 text-[10px] font-bold text-amber-700"
                          >
                            ⚠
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
                  <TableCell>
                    {b.booking_guides
                      ?.filter((g) => g.role === "guide")
                      .map((g) => g.guides?.name)
                      .join(", ") || "-"}
                  </TableCell>
                  <TableCell>
                    {(() => {
                      const today = new Date().toISOString().slice(0, 10);
                      const isManual = b.status === "completed" || b.status === "cancelled";
                      const displayStatus = isManual
                        ? b.status
                        : today >= b.start_date ? "ongoing" : "open";
                      const badgeClass =
                        displayStatus === "completed" ? "bg-green-100 text-green-700 border-transparent" :
                        displayStatus === "cancelled"  ? "bg-red-100 text-red-600 border-transparent" :
                        displayStatus === "ongoing"    ? "bg-amber-100 text-amber-700 border-transparent" :
                        "bg-[#74a2b4] text-white border-transparent";
                      return <Badge variant="secondary" className={badgeClass}>{displayStatus}</Badge>;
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
