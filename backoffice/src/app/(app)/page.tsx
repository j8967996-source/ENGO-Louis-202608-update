"use client";

import { useEffect, useState, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { naturalSortByCode } from "@/lib/natural-sort";
import { toDateStr, todayPH } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";

interface CalendarEntry {
  id: string;
  number: string;
  start_date: string;
  end_date: string;
  representative_name?: string;
  representative_contact?: string;
  tour_type: { code: string; name: string } | null;
  tour_type_id: string;
  type: "booking" | "group";
  group_id?: string | null;
  is_custom?: boolean;
  custom_type?: string | null;
  status?: string;
  has_warning?: boolean;
  warning_msg?: string;
  guides: { guide: { name: string; calendar_color: string }; role: string }[];
}

interface Guide {
  id: string;
  name: string;
  calendar_color: string;
}

interface TourType {
  id: string;
  code: string;
  name: string;
}

export default function CalendarPage() {
  const supabase = createClient();
  const router = useRouter();
  const [entries, setEntries] = useState<CalendarEntry[]>([]);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [tourTypes, setTourTypes] = useState<TourType[]>([]);
  const [currentMonth, setCurrentMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [filterGuide, setFilterGuide] = useState<string>("all");

  // Quick-add state
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddType, setQuickAddType] = useState<"booking" | "group" | "dayoff">("booking");
  const [quickAddDate, setQuickAddDate] = useState("");
  const [quickAddForm, setQuickAddForm] = useState({
    start_date: "", end_date: "", tour_type_id: "", representative_name: "",
  });
  const [quickAddDayoffGuide, setQuickAddDayoffGuide] = useState("");
  const [quickAddSaving, setQuickAddSaving] = useState(false);

  // Day offs
  const [dayoffs, setDayoffs] = useState<{ id: string; guide_id: string; start_date: string; end_date: string; guides: { name: string; calendar_color: string } }[]>([]);

  // Flight extended stay shadows
  const [flightShadows, setFlightShadows] = useState<{ date: string; bookingId: string; bookingNumber: string; label: string; pax: number; color: string; type: string; shadowType: "early" | "extended" }[]>([]);

  // Flight shadow popover
  const [flightPopover, setFlightPopover] = useState<{ bookingId: string; label: string; bookingNumber: string; x: number; y: number } | null>(null);
  const [flightPopoverData, setFlightPopoverData] = useState<{ id: string; flight_date: string; flight_time: string | null; departure_airport: string; arrival_airport: string; type: string; notes: string | null }[] | null>(null);
  const flightPopoverRef = useRef<HTMLDivElement>(null);

  // Popover preview state
  const [popover, setPopover] = useState<{ entry: CalendarEntry; x: number; y: number } | null>(null);
  const [popoverDetail, setPopoverDetail] = useState<{ pax: number; bookings: { id: string; number: string; label: string; pax: number }[] } | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Dayoff edit state
  const [dayoffEditOpen, setDayoffEditOpen] = useState(false);
  const [dayoffEditData, setDayoffEditData] = useState<{ id: string; guide_id: string; start_date: string; end_date: string } | null>(null);
  const [dayoffEditSaving, setDayoffEditSaving] = useState(false);

  // "+N more" popover for cells with too many items
  const [dayMorePopover, setDayMorePopover] = useState<{
    date: Date;
    entries: CalendarEntry[];
    shadows: typeof flightShadows;
    dayoffs: typeof dayoffs;
    x: number;
    y: number;
  } | null>(null);
  const dayMorePopoverRef = useRef<HTMLDivElement>(null);

  // 每格最多顯示的項目數 (含 entries + flight shadows + dayoffs)
  // 超過時會顯示 "+N more" 膠囊讓使用者點開看全部
  const MAX_VISIBLE_ITEMS = 4;

  useEffect(() => {
    fetchData();
  }, [currentMonth]);

  useEffect(() => {
    supabase.from("guides").select("id, name, calendar_color").eq("active", true).then(({ data }) => setGuides(data || []));
    supabase.from("tour_types").select("id, code, name").eq("active", true).order("code").then(({ data }) => setTourTypes(naturalSortByCode(data || [])));
  }, []);

  // Close popovers on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopover(null); setPopoverDetail(null);
      }
      if (flightPopoverRef.current && !flightPopoverRef.current.contains(e.target as Node)) {
        setFlightPopover(null); setFlightPopoverData(null);
      }
      if (dayMorePopoverRef.current && !dayMorePopoverRef.current.contains(e.target as Node)) {
        setDayMorePopover(null);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  async function fetchData() {
    // Compute the full visible grid range (including prev/next month overflow)
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    const lastOfMonth = new Date(year, month + 1, 0);
    const gridStart = new Date(firstOfMonth);
    gridStart.setDate(gridStart.getDate() - firstOfMonth.getDay());
    const trailingDays = (6 - lastOfMonth.getDay());
    const gridEnd = new Date(lastOfMonth);
    gridEnd.setDate(gridEnd.getDate() + trailingDays);
    const startOfMonth = toDateStr(gridStart);
    const endOfMonth = toDateStr(gridEnd);

    const [bookingRes, groupRes, dayoffRes] = await Promise.all([
      supabase
        .from("bookings")
        .select(
          "id, booking_number, start_date, end_date, representative_name, representative_contact, tour_type_id, group_id, is_custom, custom_type, status, tour_types(code, name), booking_guides(role, guides(name, calendar_color)), hotel_reservations(id), flights(id, flight_time)"
        )
        .or(`and(start_date.lte.${endOfMonth},end_date.gte.${startOfMonth})`),
      supabase
        .from("groups")
        .select(
          "id, group_number, start_date, end_date, tour_type_id, tour_types(code, name), group_guides(role, guides(name, calendar_color))"
        )
        .or(`and(start_date.lte.${endOfMonth},end_date.gte.${startOfMonth})`),
      supabase
        .from("guide_dayoffs")
        .select("id, guide_id, start_date, end_date, guides(name, calendar_color)")
        .or(`and(start_date.lte.${endOfMonth},end_date.gte.${startOfMonth})`),
    ]);

    setDayoffs((dayoffRes.data || []) as any);

    const bookings: CalendarEntry[] = (bookingRes.data || []).map((b: any) => {
      // 防呆: 檢查沒訂房 / 沒填飛機時間 (day tour 全部跳過)
      const issues: string[] = [];
      const isDayTour = b.is_custom && b.custom_type === "day_tour";
      if (b.status !== "cancelled" && !isDayTour) {
        if ((b.hotel_reservations?.length || 0) === 0) issues.push("No rooms");
        const validFlights = (b.flights || []).filter((f: any) => f.flight_time).length;
        if (validFlights < 2) issues.push("Flight time missing");
      }
      return {
        id: b.id,
        number: b.booking_number,
        start_date: b.start_date,
        end_date: b.end_date,
        representative_name: b.representative_name,
        representative_contact: b.representative_contact,
        tour_type: b.tour_types,
        tour_type_id: b.tour_type_id,
        type: "booking" as const,
        group_id: b.group_id,
        is_custom: b.is_custom,
        custom_type: b.custom_type,
        status: b.status,
        has_warning: issues.length > 0,
        warning_msg: issues.join(" · "),
        guides: (b.booking_guides || []).map((bg: any) => ({
          guide: bg.guides,
          role: bg.role,
        })),
      };
    });

    const grps: CalendarEntry[] = (groupRes.data || []).map((g: any) => ({
      id: g.id,
      number: g.group_number,
      start_date: g.start_date,
      end_date: g.end_date,
      tour_type: g.tour_types,
      tour_type_id: g.tour_type_id,
      type: "group" as const,
      guides: (g.group_guides || []).map((gg: any) => ({
        guide: gg.guides,
        role: gg.role,
      })),
    }));

    // Deduplicate: if booking has group_id, hide it (show group instead)
    const standaloneBookings = bookings.filter((b) => !b.group_id);
    const allEntries = [...standaloneBookings, ...grps];
    // Sort by start_date ascending so later-starting events appear lower
    allEntries.sort((a, b) => (a.start_date > b.start_date ? 1 : a.start_date < b.start_date ? -1 : 0));
    setEntries(allEntries);

    // Fetch flights for all bookings to find extended stays
    const allBookingIds = bookings.map((b) => b.id);
    if (allBookingIds.length > 0) {
      const [{ data: flightData }, { data: guestData }] = await Promise.all([
        supabase.from("flights").select("flight_date, type, booking_id").in("booking_id", allBookingIds),
        supabase.from("guests").select("booking_id").in("booking_id", allBookingIds).eq("is_cancelled", false),
      ]);

      if (flightData) {
        const paxByBooking: Record<string, number> = {};
        for (const g of guestData || []) paxByBooking[g.booking_id] = (paxByBooking[g.booking_id] || 0) + 1;
        const shadows: typeof flightShadows = [];
        for (const flight of flightData) {
          const bk = bookings.find((b) => b.id === flight.booking_id);
          if (!bk) continue;
          // Determine the effective range (group or booking dates)
          const effectiveStart = bk.group_id
            ? grps.find((g) => g.id === bk.group_id)?.start_date || bk.start_date
            : bk.start_date;
          const effectiveEnd = bk.group_id
            ? grps.find((g) => g.id === bk.group_id)?.end_date || bk.end_date
            : bk.end_date;

          if (flight.flight_date < effectiveStart || flight.flight_date > effectiveEnd) {
            const color = getEntryColor(bk.group_id
              ? grps.find((g) => g.id === bk.group_id) || bk
              : bk);
            shadows.push({
              date: flight.flight_date,
              bookingId: bk.id,
              bookingNumber: bk.number,
              label: bk.representative_contact || bk.representative_name || bk.number,
              pax: paxByBooking[bk.id] || 0,
              color,
              type: flight.type,
              shadowType: flight.flight_date < effectiveStart ? "early" : "extended",
            });
          }
        }
        setFlightShadows(shadows);
      } else {
        setFlightShadows([]);
      }
    }
  }

  const daysInMonth = useMemo(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const days: Date[] = [];
    const totalDays = new Date(year, month + 1, 0).getDate();
    for (let d = 1; d <= totalDays; d++) {
      days.push(new Date(year, month, d));
    }
    return days;
  }, [currentMonth]);

  const filteredEntries = useMemo(() => {
    if (filterGuide === "all") return entries;
    return entries.filter((g) =>
      g.guides.some((gg) => gg.guide?.name === filterGuide)
    );
  }, [entries, filterGuide]);

  function getEntryColor(entry: CalendarEntry) {
    const mainGuide = entry.guides.find((g) => g.role === "guide");
    return mainGuide?.guide?.calendar_color || "#6B7280";
  }

  function getEntryBackground(entry: CalendarEntry) {
    const guideColors = entry.guides
      .filter((g) => g.role === "guide" && g.guide?.calendar_color)
      .map((g) => g.guide.calendar_color);
    if (guideColors.length >= 2) {
      return `linear-gradient(to bottom, ${guideColors[0]} 50%, ${guideColors[1]} 50%)`;
    }
    return guideColors[0] || "#6B7280";
  }

  function prevMonth() {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  }
  function nextMonth() {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  }

  const monthLabel = currentMonth.toLocaleString("en-US", {
    year: "numeric",
    month: "long",
  });

  // Build a calendar grid (Sun-Sat) with prev/next month overflow
  const calendarCells: Date[] = useMemo(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    const lastOfMonth = new Date(year, month + 1, 0);
    const startDay = new Date(firstOfMonth);
    startDay.setDate(startDay.getDate() - firstOfMonth.getDay());
    const trailingDays = 6 - lastOfMonth.getDay();
    const endDay = new Date(lastOfMonth);
    endDay.setDate(endDay.getDate() + trailingDays);
    const cells: Date[] = [];
    for (let d = new Date(startDay); d <= endDay; d.setDate(d.getDate() + 1)) {
      cells.push(new Date(d));
    }
    return cells;
  }, [currentMonth]);

  function entriesOnDay(date: Date) {
    const d = toDateStr(date);
    return filteredEntries.filter((g) => g.start_date <= d && g.end_date >= d);
  }

  function shadowsOnDay(date: Date) {
    const d = toDateStr(date);
    return flightShadows.filter((s) => s.date === d);
  }

  // Band rendering helpers
  function isStartDay(entry: CalendarEntry, date: Date) {
    return entry.start_date === toDateStr(date);
  }
  function isEndDay(entry: CalendarEntry, date: Date) {
    return entry.end_date === toDateStr(date);
  }

  // Quick-add
  function openQuickAdd(date: Date) {
    const d = toDateStr(date);
    setQuickAddDate(d);
    setQuickAddForm({ start_date: d, end_date: d, tour_type_id: "", representative_name: "" });
    setQuickAddType("booking");
    setQuickAddDayoffGuide("");
    setQuickAddOpen(true);
  }

  async function handleQuickAdd() {
    setQuickAddSaving(true);

    if (quickAddType === "dayoff") {
      if (!quickAddForm.start_date || !quickAddForm.end_date || !quickAddDayoffGuide) {
        toast.error("Fill required fields"); setQuickAddSaving(false); return;
      }
      if (quickAddForm.end_date < quickAddForm.start_date) {
        toast.error("結束日期不能早於起始日期"); setQuickAddSaving(false); return;
      }
      const { error } = await supabase.from("guide_dayoffs").insert({
        guide_id: quickAddDayoffGuide,
        start_date: quickAddForm.start_date,
        end_date: quickAddForm.end_date,
      });
      if (error) toast.error(error.message);
      else { toast.success("Day off saved"); setQuickAddOpen(false); fetchData(); }
      setQuickAddSaving(false);
      return;
    }

    if (!quickAddForm.start_date || !quickAddForm.end_date || !quickAddForm.tour_type_id) {
      toast.error("Fill required fields"); setQuickAddSaving(false); return;
    }
    if (quickAddForm.end_date < quickAddForm.start_date) {
      toast.error("結束日期不能早於起始日期"); setQuickAddSaving(false); return;
    }

    const [yy, mm, dd] = quickAddForm.start_date.split("-");
    const prefix = quickAddType === "booking"
      ? `BK-${yy.slice(2)}${mm}${dd}`
      : `GR-${yy.slice(2)}${mm}${dd}`;

    const table = quickAddType === "booking" ? "bookings" : "groups";
    const numCol = quickAddType === "booking" ? "booking_number" : "group_number";
    const { count } = await supabase.from(table).select("id", { count: "exact", head: true }).like(numCol, `${prefix}%`);
    const seq = String((count || 0) + 1).padStart(3, "0");
    const number = `${prefix}-${seq}`;

    const payload: any = {
      [numCol]: number,
      start_date: quickAddForm.start_date,
      end_date: quickAddForm.end_date,
      tour_type_id: quickAddForm.tour_type_id,
    };
    if (quickAddType === "booking") {
      payload.representative_name = quickAddForm.representative_name || "TBD";
    }

    const { data, error } = await supabase.from(table).insert(payload).select("id").single();
    if (error) {
      toast.error(error.message);
    } else {
      toast.success(`${quickAddType === "booking" ? "Booking" : "Group"} ${number} created`);
      setQuickAddOpen(false);
      fetchData();
      router.push(quickAddType === "booking" ? `/bookings/${data.id}` : `/groups/${data.id}`);
    }
    setQuickAddSaving(false);
  }

  // Dayoff edit / delete
  async function handleDayoffUpdate() {
    if (!dayoffEditData) return;
    if (dayoffEditData.end_date < dayoffEditData.start_date) {
      toast.error("結束日期不能早於起始日期"); return;
    }
    setDayoffEditSaving(true);
    const { error } = await supabase.from("guide_dayoffs").update({
      guide_id: dayoffEditData.guide_id,
      start_date: dayoffEditData.start_date,
      end_date: dayoffEditData.end_date,
    }).eq("id", dayoffEditData.id);
    if (error) toast.error(error.message);
    else { toast.success("Day off updated"); setDayoffEditOpen(false); fetchData(); }
    setDayoffEditSaving(false);
  }

  async function handleDayoffDelete() {
    if (!dayoffEditData) return;
    if (!window.confirm("確定刪除這筆請假？")) return;
    setDayoffEditSaving(true);
    const { error } = await supabase.from("guide_dayoffs").delete().eq("id", dayoffEditData.id);
    if (error) toast.error(error.message);
    else { toast.success("Day off deleted"); setDayoffEditOpen(false); fetchData(); }
    setDayoffEditSaving(false);
  }

  // Flight shadow popover click
  async function handleFlightShadowClick(e: React.MouseEvent, shadow: typeof flightShadows[0]) {
    e.stopPropagation();
    const rect = (e.target as HTMLElement).getBoundingClientRect();
    setFlightPopover({ bookingId: shadow.bookingId, label: shadow.label, bookingNumber: shadow.bookingNumber, x: rect.left, y: rect.bottom + 4 });
    setFlightPopoverData(null);
    const { data } = await supabase
      .from("flights")
      .select("id, flight_date, flight_time, departure_airport, arrival_airport, type, notes")
      .eq("booking_id", shadow.bookingId)
      .order("flight_date");
    setFlightPopoverData(data || []);
  }

  // Popover
  async function handleEntryClick(e: React.MouseEvent, entry: CalendarEntry) {
    e.preventDefault();
    e.stopPropagation();
    const rect = (e.target as HTMLElement).getBoundingClientRect();
    setPopover({ entry, x: rect.left, y: rect.bottom + 4 });
    setPopoverDetail(null);

    if (entry.type === "group") {
      // Fetch bookings in this group + their pax
      const { data: bkgs } = await supabase
        .from("bookings")
        .select("id, booking_number, representative_name, representative_contact, guests(id, is_cancelled)")
        .eq("group_id", entry.id);
      const bookings = (bkgs || []).map((b: any) => ({
        id: b.id,
        number: b.booking_number,
        label: b.representative_contact || b.representative_name || b.booking_number,
        pax: (b.guests || []).filter((g: any) => !g.is_cancelled).length,
      }));
      const pax = bookings.reduce((s: number, b: any) => s + b.pax, 0);
      setPopoverDetail({ pax, bookings });
    } else {
      // Fetch pax for this booking
      const { count } = await supabase
        .from("guests")
        .select("id", { count: "exact", head: true })
        .eq("booking_id", entry.id)
        .eq("is_cancelled", false);
      setPopoverDetail({ pax: count || 0, bookings: [] });
    }
  }

  const today = todayPH();

  return (
    <div className="space-y-4 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-[#111827]">Calendar</h1>
        <div className="flex flex-wrap items-center gap-2 md:gap-3">
          <button
            onClick={() => {
              const td = todayPH();
              setQuickAddDate(td);
              setQuickAddForm({ start_date: td, end_date: td, tour_type_id: "", representative_name: "" });
              setQuickAddOpen(true);
            }}
            className="rounded-lg bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#628d9e]"
          >
            + Quick Add
          </button>
          <Select value={filterGuide} onValueChange={(v) => setFilterGuide(v ?? "all")}>
            <SelectTrigger className="h-9 w-[120px] md:w-[180px] rounded-lg border-[#e5e7eb] bg-white text-sm">
              <SelectValue placeholder="All Guides" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Guides</SelectItem>
              {guides.map((g) => (
                <SelectItem key={g.id} value={g.name}>
                  <span className="flex items-center gap-2">
                    <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: g.calendar_color }} />
                    {g.name}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-1 rounded-lg border border-[#e5e7eb] bg-white">
            <button onClick={prevMonth} className="px-3 py-1.5 text-sm text-[#6b7280] hover:text-[#111827]">
              &larr;
            </button>
            <span className="min-w-[100px] md:min-w-[140px] text-center text-sm font-medium text-[#111827]">
              {monthLabel}
            </span>
            <button onClick={nextMonth} className="px-3 py-1.5 text-sm text-[#6b7280] hover:text-[#111827]">
              &rarr;
            </button>
          </div>
        </div>
      </div>

      {/* Calendar Grid */}
      <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]" style={{ height: "calc(100vh - 180px)" }}>
        {/* Day headers */}
        <div className="grid shrink-0 grid-cols-7">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div
              key={d}
              className="border-b border-r border-[#e5e7eb] bg-[#f9fafb] px-2 py-2.5 text-center text-xs font-semibold uppercase tracking-wide text-[#6b7280]"
            >
              {d}
            </div>
          ))}
        </div>
        {/* Day cells */}
        <div className="grid grid-cols-7" style={{ gridTemplateRows: `repeat(${Math.ceil(calendarCells.length / 7)}, 1fr)`, height: "calc(100% - 37px)" }}>
          {calendarCells.map((date, i) => {
            const isCurrentMonth = date.getMonth() === currentMonth.getMonth();
            const isToday = toDateStr(date) === today;
            const dayEntries = entriesOnDay(date);
            const dayShadows = shadowsOnDay(date);
            const dateStr = toDateStr(date);
            const dayDayoffs = dayoffs.filter((d) => d.start_date <= dateStr && d.end_date >= dateStr);
            // 計算可見項目: 超過 MAX 時保留一格給 "+N more" 膠囊
            const totalItems = dayEntries.length + dayShadows.length + dayDayoffs.length;
            const overflowCount = totalItems > MAX_VISIBLE_ITEMS ? totalItems - (MAX_VISIBLE_ITEMS - 1) : 0;
            let entriesBudget = dayEntries.length;
            let shadowsBudget = dayShadows.length;
            let dayoffsBudget = dayDayoffs.length;
            if (overflowCount > 0) {
              let budget = MAX_VISIBLE_ITEMS - 1;
              entriesBudget = Math.min(budget, dayEntries.length);
              budget -= entriesBudget;
              shadowsBudget = Math.min(budget, dayShadows.length);
              budget -= shadowsBudget;
              dayoffsBudget = Math.min(budget, dayDayoffs.length);
            }
            const visibleEntries = dayEntries.slice(0, entriesBudget);
            const visibleShadows = dayShadows.slice(0, shadowsBudget);
            const visibleDayoffs = dayDayoffs.slice(0, dayoffsBudget);
            return (
              <div
                key={i}
                className={`relative border-b border-r border-[#e5e7eb] p-1 overflow-hidden cursor-pointer ${
                  isCurrentMonth ? "bg-white hover:bg-[#fafbfc]" : "bg-[#f9fafb]"
                } ${isToday ? "ring-2 ring-inset ring-[#83ccbb]/40" : ""}`}
                onDoubleClick={() => openQuickAdd(date)}
              >
                <>
                  <div className={`mb-0.5 text-[11px] font-medium ${isToday ? "text-[#83ccbb]" : isCurrentMonth ? "text-[#9ca3af]" : "text-[#d1d5db]"}`}>
                    {date.getDate()}
                  </div>
                    <div className="space-y-px">
                      {visibleEntries.map((entry) => {
                        const color = getEntryColor(entry);
                        const background = getEntryBackground(entry);
                        const isStart = isStartDay(entry, date);
                        const isEnd = isEndDay(entry, date);
                        return (
                          <div key={entry.id} className="relative">
                            <div
                              onClick={(e) => handleEntryClick(e, entry)}
                              className={`flex items-center truncate py-[3px] text-[10px] font-medium text-white transition-opacity hover:opacity-90 cursor-pointer ${
                                isStart && isEnd
                                  ? "rounded-md px-1.5 mx-0.5"
                                  : isStart
                                  ? "rounded-l-md pl-1.5 pr-0"
                                  : isEnd
                                  ? "rounded-r-md pl-0 pr-0 mr-0.5"
                                  : "px-0"
                              }`}
                              style={{
                                background,
                                marginLeft: isStart ? "2px" : "0",
                                marginRight: isEnd ? "2px" : "0",
                              }}
                              title={`${entry.number} - ${entry.tour_type?.name || ""}`}
                            >
                              {isStart && (
                                <span className="truncate">
                                  {entry.type === "group" ? "★ " : ""}
                                  {entry.is_custom ? (entry.custom_type === "day_tour" ? "☀ " : "♥ ") : ""}
                                  {entry.has_warning && <span title={entry.warning_msg}>⚠ </span>}
                                  {entry.number}
                                </span>
                              )}
                            </div>
                            {isEnd && !isStart && (
                              <div style={{
                                position: "absolute",
                                right: "2px",
                                top: "-6px",
                                bottom: "-6px",
                                width: "4px",
                                backgroundColor: color,
                                borderRadius: "2px",
                              }} />
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {/* Flight extended stay shadows */}
                    {visibleShadows.length > 0 && (
                      <div className="space-y-px mt-px">
                        {visibleShadows.map((shadow, si) => (
                          <div
                            key={`shadow-${si}`}
                            className="flex items-center truncate px-1 py-[4px] text-[11px] font-medium cursor-pointer hover:opacity-70"
                            style={{
                              color: shadow.color,
                            }}
                            title={`${shadow.bookingNumber} - ${shadow.shadowType === "early" ? "Early arrival" : "Extended stay"} (${shadow.type})`}
                            onClick={(e) => handleFlightShadowClick(e, shadow)}
                          >
                            ✈ {shadow.label}{shadow.pax > 0 ? ` ×${shadow.pax}` : ""}
                          </div>
                        ))}
                      </div>
                    )}
                    {/* Guide day offs */}
                    {visibleDayoffs.length > 0 && (
                      <div className="space-y-px mt-px">
                        {visibleDayoffs.map((d: any) => {
                          const isStart = d.start_date === dateStr;
                          const isEnd = d.end_date === dateStr;
                          return (
                            <div key={d.id} className="relative">
                              <div
                                className={`flex items-center gap-1 py-[3px] text-[10px] font-medium bg-[#d1d5db] text-[#6b7280] cursor-pointer hover:bg-[#c4c9d1] transition-colors ${
                                  isStart && isEnd ? "rounded-md px-1.5 mx-0.5"
                                  : isStart ? "rounded-l-md pl-1.5 pr-0"
                                  : isEnd ? "rounded-r-md pl-0 pr-0 mr-0.5"
                                  : "px-0"
                                }`}
                                style={{
                                  marginLeft: isStart ? "2px" : "0",
                                  marginRight: isEnd ? "2px" : "0",
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDayoffEditData({ id: d.id, guide_id: d.guide_id, start_date: d.start_date, end_date: d.end_date });
                                  setDayoffEditOpen(true);
                                }}
                              >
                                {isStart && <><span className="italic font-bold">zz</span><span className="truncate">{d.guides?.name} off</span></>}
                              </div>
                              {isEnd && !isStart && (
                                <div style={{
                                  position: "absolute",
                                  right: "2px",
                                  top: "-6px",
                                  bottom: "-6px",
                                  width: "4px",
                                  backgroundColor: "#9ca3af",
                                  borderRadius: "2px",
                                }} />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {/* +N more 膠囊 */}
                    {overflowCount > 0 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                          setDayMorePopover({
                            date,
                            entries: dayEntries,
                            shadows: dayShadows,
                            dayoffs: dayDayoffs,
                            x: rect.left,
                            y: rect.bottom + 4,
                          });
                        }}
                        className="mt-px w-full rounded-md bg-[#f3f4f6] px-1.5 py-[3px] text-left text-[10px] font-medium text-[#6b7280] hover:bg-[#e5e7eb]"
                      >
                        +{overflowCount} more
                      </button>
                    )}
                </>
              </div>
            );
          })}
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4">
        {guides.map((g) => (
          <span key={g.id} className="flex items-center gap-1.5 text-xs text-[#6b7280]">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: g.calendar_color }} />
            {g.name}
          </span>
        ))}
        <span className="text-xs text-[#9ca3af]">★ = Group</span>
        <span className="text-xs text-[#9ca3af]">✈ = Extended stay (flight outside group dates)</span>
        <span className="text-xs text-[#9ca3af]">Double-click date to quick-add</span>
      </div>

      {/* +N more Popover */}
      {dayMorePopover && (
        <div
          ref={dayMorePopoverRef}
          className="fixed z-50 rounded-xl border border-[#e5e7eb] bg-white p-3 shadow-lg"
          style={{
            width: window.innerWidth < 768 ? window.innerWidth - 32 : 280,
            left: window.innerWidth < 768 ? 16 : Math.min(dayMorePopover.x, window.innerWidth - 290),
            ...(dayMorePopover.y > window.innerHeight * 0.6
              ? { bottom: window.innerHeight - dayMorePopover.y + 8 }
              : { top: dayMorePopover.y }),
          }}
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#111827]">
                {dayMorePopover.date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}
              </span>
              <span className="text-[11px] text-[#9ca3af]">
                {dayMorePopover.entries.length + dayMorePopover.shadows.length + dayMorePopover.dayoffs.length} items
              </span>
            </div>
            <div className="max-h-[320px] space-y-1 overflow-y-auto">
              {dayMorePopover.entries.map((entry) => {
                const background = getEntryBackground(entry);
                return (
                  <div
                    key={entry.id}
                    onClick={(e) => {
                      setDayMorePopover(null);
                      handleEntryClick(e, entry);
                    }}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[11px] text-white hover:opacity-90"
                    style={{ background }}
                  >
                    <span className="truncate">
                      {entry.type === "group" ? "★ " : ""}
                      {entry.is_custom ? (entry.custom_type === "day_tour" ? "☀ " : "♥ ") : ""}
                      {entry.has_warning && <span title={entry.warning_msg}>⚠ </span>}
                      {entry.number}
                    </span>
                    {(entry.representative_contact || entry.representative_name) && (
                      <span className="ml-auto truncate text-white/80">
                        {entry.representative_contact || entry.representative_name}
                      </span>
                    )}
                  </div>
                );
              })}
              {dayMorePopover.shadows.map((shadow, si) => (
                <div
                  key={`pop-shadow-${si}`}
                  onClick={(e) => {
                    setDayMorePopover(null);
                    handleFlightShadowClick(e, shadow);
                  }}
                  className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed px-2 py-1.5 text-[11px] font-medium hover:bg-[#f9fafb]"
                  style={{ color: shadow.color, borderColor: shadow.color }}
                >
                  <span className="truncate">✈ {shadow.label}{shadow.pax > 0 ? ` ×${shadow.pax}` : ""}</span>
                  <span className="ml-auto text-[10px] text-[#9ca3af]">{shadow.shadowType === "early" ? "Early" : "Extended"}</span>
                </div>
              ))}
              {dayMorePopover.dayoffs.map((d: any) => (
                <div
                  key={`pop-dayoff-${d.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setDayMorePopover(null);
                    setDayoffEditData({ id: d.id, guide_id: d.guide_id, start_date: d.start_date, end_date: d.end_date });
                    setDayoffEditOpen(true);
                  }}
                  className="flex cursor-pointer items-center gap-2 rounded-md bg-[#d1d5db] px-2 py-1.5 text-[11px] font-medium text-[#6b7280] hover:bg-[#c4c9d1]"
                >
                  <span className="italic font-bold">zz</span>
                  <span className="truncate">{d.guides?.name} off</span>
                </div>
              ))}
            </div>
            <button
              onClick={() => setDayMorePopover(null)}
              className="w-full rounded-md border border-[#e5e7eb] px-3 py-1.5 text-xs text-[#6b7280] hover:bg-[#f3f4f6]"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Flight Shadow Popover */}
      {flightPopover && (
        <div
          ref={flightPopoverRef}
          className="fixed z-50 rounded-xl border border-[#e5e7eb] bg-white p-4 shadow-lg"
          style={{
            width: window.innerWidth < 768 ? window.innerWidth - 32 : 320,
            left: window.innerWidth < 768 ? 16 : Math.min(flightPopover.x, window.innerWidth - 330),
            ...(flightPopover.y > window.innerHeight * 0.6
              ? { bottom: window.innerHeight - flightPopover.y + 8 }
              : { top: flightPopover.y }),
          }}
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#111827]">{flightPopover.label}</span>
              <span className="rounded-full bg-[#f3f4f6] px-2.5 py-0.5 text-xs text-[#6b7280]">✈ Extended Stay</span>
            </div>
            <div className="text-xs text-[#9ca3af]">{flightPopover.bookingNumber}</div>
            {flightPopoverData === null ? (
              <div className="text-[11px] text-[#9ca3af]">Loading...</div>
            ) : flightPopoverData.length === 0 ? (
              <div className="text-[11px] text-[#9ca3af]">No flights found.</div>
            ) : (
              <div className="space-y-1.5 rounded-lg bg-[#f9fafb] px-3 py-2">
                {flightPopoverData.map((f) => (
                  <div key={f.id} className="space-y-0.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-[#111827]">{f.type === "pickup" ? "✈ Arrival" : "✈ Departure"}</span>
                      <span className="text-[#6b7280]">{f.flight_date}{f.flight_time ? ` ${f.flight_time}` : ""}</span>
                    </div>
                    <div className="text-[11px] text-[#6b7280]">{f.departure_airport} → {f.arrival_airport}</div>
                    {f.notes && <div className="text-[10px] text-[#9ca3af]">{f.notes}</div>}
                  </div>
                ))}
              </div>
            )}
            <div className="flex gap-2 pt-1">
              <a
                href={`/bookings/${flightPopover.bookingId}`}
                className="rounded-md bg-[#74a2b4] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#628d9e]"
              >
                Open Booking
              </a>
              <button
                onClick={() => { setFlightPopover(null); setFlightPopoverData(null); }}
                className="rounded-md border border-[#e5e7eb] px-3 py-1.5 text-xs text-[#6b7280] hover:bg-[#f3f4f6]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Popover Preview */}
      {popover && (
        <div
          ref={popoverRef}
          className="fixed z-50 rounded-xl border border-[#e5e7eb] bg-white p-4 shadow-lg"
          style={{
            width: window.innerWidth < 768 ? window.innerWidth - 32 : 288,
            left: window.innerWidth < 768 ? 16 : Math.min(popover.x, window.innerWidth - 300),
            ...(popover.y > window.innerHeight * 0.6
              ? { bottom: window.innerHeight - popover.y + 8 }
              : { top: popover.y }),
          }}
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#111827]">{popover.entry.number}</span>
              {popover.entry.is_custom ? (
                <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                  popover.entry.custom_type === "day_tour"
                    ? "border-emerald-300 bg-emerald-50 text-emerald-600"
                    : "border-amber-300 bg-amber-50 text-amber-600"
                }`}>
                  {popover.entry.custom_type === "day_tour" ? "☀ Day Tour" : "♥ Private"}
                </span>
              ) : (
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${popover.entry.type === "group" ? "bg-[#74a2b4]/20 text-[#74a2b4]" : "bg-[#f3f4f6] text-[#6b7280]"}`}>
                  {popover.entry.type === "group" ? "★ Group" : "Booking"}
                </span>
              )}
            </div>
            {popover.entry.tour_type && (
              <div className="text-xs text-[#6b7280]">
                Tour: {popover.entry.tour_type.code} - {popover.entry.tour_type.name}
              </div>
            )}
            <div className="text-xs text-[#6b7280]">
              {popover.entry.start_date} ~ {popover.entry.end_date}
            </div>
            {(popover.entry.representative_contact || popover.entry.representative_name) && (
              <div className="text-xs text-[#6b7280]">
                {popover.entry.representative_contact || popover.entry.representative_name}
              </div>
            )}
            {popover.entry.guides.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {popover.entry.guides.map((g, i) => (
                  <span key={i} className="flex items-center gap-1 rounded-md bg-[#f3f4f6] px-2 py-0.5 text-[10px]">
                    <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: g.guide?.calendar_color }} />
                    {g.guide?.name} ({g.role})
                  </span>
                ))}
              </div>
            )}
            {popoverDetail ? (
              <div className="space-y-1.5 rounded-lg bg-[#f9fafb] px-3 py-2">
                <div className="text-xs font-medium text-[#111827]">
                  Total Pax: <span className="text-[#74a2b4]">{popoverDetail.pax} pax</span>
                </div>
                {popoverDetail.bookings.length > 0 && (
                  <div className="space-y-0.5">
                    {popoverDetail.bookings.map((b) => (
                      <div key={b.id} className="flex items-center justify-between text-[11px] text-[#6b7280]">
                        <a href={`/bookings/${b.id}`} className="hover:text-[#74a2b4] hover:underline" title={b.number}>{b.label}</a>
                        <span>{b.pax} pax</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-[#9ca3af]">Loading...</div>
            )}
            <div className="flex gap-2 pt-1">
              <a
                href={popover.entry.type === "booking" ? `/bookings/${popover.entry.id}` : `/groups/${popover.entry.id}`}
                className="rounded-md bg-[#74a2b4] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#628d9e]"
              >
                Open Detail
              </a>
              <button
                onClick={() => setPopover(null)}
                className="rounded-md border border-[#e5e7eb] px-3 py-1.5 text-xs text-[#6b7280] hover:bg-[#f3f4f6]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dayoff Edit Dialog */}
      <Dialog open={dayoffEditOpen} onOpenChange={setDayoffEditOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Guide Day Off</DialogTitle>
          </DialogHeader>
          {dayoffEditData && (
            <div className="space-y-3 py-2">
              <div className="space-y-1.5">
                <Label>Guide *</Label>
                <Select value={dayoffEditData.guide_id} onValueChange={(v) => setDayoffEditData((p) => p ? { ...p, guide_id: v ?? "" } : p)}>
                  <SelectTrigger>
                    <span data-slot="select-value" className="flex flex-1 text-left text-sm">
                      {dayoffEditData.guide_id && guides.length > 0
                        ? (() => { const g = guides.find((x) => x.id === dayoffEditData.guide_id); return g ? <span className="flex items-center gap-2"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: g.calendar_color }} />{g.name}</span> : null; })()
                        : <span className="text-muted-foreground">Select guide...</span>}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    {guides.map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        <span className="flex items-center gap-2">
                          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: g.calendar_color }} />
                          {g.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Start Date *</Label>
                  <DatePicker value={dayoffEditData.start_date} onChange={(v) => setDayoffEditData((p) => p ? { ...p, start_date: v } : p)} />
                </div>
                <div className="space-y-1.5">
                  <Label>End Date *</Label>
                  <DatePicker value={dayoffEditData.end_date} onChange={(v) => setDayoffEditData((p) => p ? { ...p, end_date: v } : p)} defaultMonth={dayoffEditData.start_date} />
                </div>
              </div>
            </div>
          )}
          <DialogFooter className="flex justify-between gap-2">
            <button
              onClick={handleDayoffDelete}
              disabled={dayoffEditSaving}
              className="rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-100 disabled:opacity-50"
            >
              Delete
            </button>
            <div className="flex gap-2">
              <button onClick={() => setDayoffEditOpen(false)} className="rounded-md border border-[#e5e7eb] px-4 py-2 text-sm hover:bg-[#f3f4f6]">
                Cancel
              </button>
              <button onClick={handleDayoffUpdate} disabled={dayoffEditSaving} className="rounded-md bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white hover:bg-[#628d9e] disabled:opacity-50">
                {dayoffEditSaving ? "Saving..." : "Save"}
              </button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Quick Add Dialog */}
      <Dialog open={quickAddOpen} onOpenChange={setQuickAddOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Quick Add</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>Type</Label>
              <Select value={quickAddType} onValueChange={(v) => setQuickAddType(v as "booking" | "group" | "dayoff")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="booking">Booking</SelectItem>
                  <SelectItem value="group">Group</SelectItem>
                  <SelectItem value="dayoff">zz Guide Day Off</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Start Date *</Label>
                <DatePicker value={quickAddForm.start_date} onChange={(v) => setQuickAddForm((p) => ({ ...p, start_date: v }))} />
              </div>
              <div className="space-y-1.5">
                <Label>End Date *</Label>
                <DatePicker value={quickAddForm.end_date} onChange={(v) => setQuickAddForm((p) => ({ ...p, end_date: v }))} defaultMonth={quickAddForm.start_date} />
              </div>
            </div>
            {quickAddType === "dayoff" ? (
              <div className="space-y-1.5">
                <Label>Guide *</Label>
                <Select value={guides.length > 0 ? (quickAddDayoffGuide || undefined) : undefined} onValueChange={(v) => setQuickAddDayoffGuide(v ?? "")}>
                  <SelectTrigger>
                    <span data-slot="select-value" className="flex flex-1 text-left text-sm">
                      {quickAddDayoffGuide && guides.length > 0
                        ? (() => { const g = guides.find((x) => x.id === quickAddDayoffGuide); return g ? g.name : null; })()
                        : <span className="text-muted-foreground">{guides.length > 0 ? "Select guide..." : "Loading..."}</span>}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    {guides.map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        <span className="flex items-center gap-2">
                          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: g.calendar_color }} />
                          {g.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label>Tour Type *</Label>
                  <Select value={tourTypes.length > 0 ? (quickAddForm.tour_type_id || undefined) : undefined} onValueChange={(v) => setQuickAddForm((p) => ({ ...p, tour_type_id: v ?? "" }))}>
                    <SelectTrigger>
                      <span data-slot="select-value" className="flex flex-1 text-left text-sm">
                        {quickAddForm.tour_type_id && tourTypes.length > 0
                          ? (() => { const t = tourTypes.find((x) => x.id === quickAddForm.tour_type_id); return t ? `${t.code} - ${t.name}` : null; })()
                          : <span className="text-muted-foreground">{tourTypes.length > 0 ? "Select..." : "Loading..."}</span>}
                      </span>
                    </SelectTrigger>
                    <SelectContent>
                      {tourTypes.map((t) => (
                        <SelectItem key={t.id} value={t.id}>{t.code} - {t.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {quickAddType === "booking" && (
                  <div className="space-y-1.5">
                    <Label>Representative Name</Label>
                    <Input value={quickAddForm.representative_name} onChange={(e) => setQuickAddForm((p) => ({ ...p, representative_name: e.target.value }))} placeholder="Optional (defaults to TBD)" />
                  </div>
                )}
              </>
            )}
          </div>
          <DialogFooter>
            <button onClick={() => setQuickAddOpen(false)} className="rounded-md border border-[#e5e7eb] px-4 py-2 text-sm hover:bg-[#f3f4f6]">Cancel</button>
            <button onClick={handleQuickAdd} disabled={quickAddSaving} className="rounded-md bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white hover:bg-[#628d9e] disabled:opacity-50">
              {quickAddSaving ? "Saving..." : quickAddType === "dayoff" ? "Save Day Off" : "Create & Open"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
