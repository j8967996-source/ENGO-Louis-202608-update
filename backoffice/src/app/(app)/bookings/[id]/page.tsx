"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Trash2, ChevronDown, ClipboardList, Receipt, FileText, CalendarCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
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
import { BookingHeader } from "@/components/booking/booking-header";
import { OrdersTab } from "@/components/booking/orders-tab";
import { FolioTab } from "@/components/booking/folio-tab";

export interface BookingData {
  id: string;
  booking_number: string;
  start_date: string;
  end_date: string;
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
  guests: { id: string; is_cancelled: boolean }[];
  updated_at?: string | null;
  updated_by_name?: string | null;
}

export default function BookingDetailPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const from = searchParams.get("from");
  const id = params.id as string;
  const isNew = id === "new";
  const supabase = createClient();

  const [booking, setBooking] = useState<BookingData | null>(null);
  const [loading, setLoading] = useState(!isNew);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sendingQuote, setSendingQuote] = useState(false);
  // Invoice / Confirmation 選人 Dialog (共用)
  const [docDialogOpen, setDocDialogOpen] = useState(false);
  const [docType, setDocType] = useState<"invoice" | "confirmation">("invoice");
  const [invoiceGuests, setInvoiceGuests] = useState<{ id: string; name_en: string; name_zh: string | null }[]>([]);
  const [selectedGuestIds, setSelectedGuestIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!isNew) fetchBooking();
  }, [id]);

  async function fetchBooking() {
    setLoading(true);
    const { data, error } = await supabase
      .from("bookings")
      .select(
        "*, tour_types(id, code, name), groups(id, group_number, start_date, end_date), booking_guides(id, guide_id, role, guides(id, name, calendar_color)), hotel_reservations(id, reservation_data), flights(id, flight_time), guests(id, is_cancelled)"
      )
      .eq("id", id)
      .single();
    if (error) {
      toast.error("Booking not found");
    } else {
      setBooking(data as unknown as BookingData);
    }
    setLoading(false);
  }

  async function handleStatusChange(newStatus: string) {
    if (!booking) return;
    const { error } = await supabase.from("bookings").update({ status: newStatus }).eq("id", id);
    if (error) toast.error(error.message);
    else setBooking({ ...booking, status: newStatus });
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

  async function sendQuote() {
    if (!booking || sendingQuote) return;
    setSendingQuote(true);
    try {
      const res = await fetch("/api/quote/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ booking_id: booking.id }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success("報價已送出給客人！");
        setBooking({ ...booking, status: "quoted" });
      } else {
        toast.error(data.error || "送出失敗");
      }
    } catch {
      toast.error("送出失敗");
    } finally {
      setSendingQuote(false);
    }
  }

  async function handleDelete() {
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
            {!isNew && booking?.updated_at && (
              <span className="text-[10px] text-[#9ca3af]" title={formatDateTime(booking.updated_at)}>
                Last updated {formatDateTime(booking.updated_at)}
                {booking.updated_by_name ? ` by ${booking.updated_by_name}` : ""}
              </span>
            )}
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
                    {displayStatus}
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
            // 房間人數合計 (Cloudbeds 已同步的 reservation 才算)
            const roomCapacity = (booking.hotel_reservations || []).reduce((sum, r) => {
              const d = r.reservation_data || {};
              return sum + (Number(d.adults) || 0) + (Number(d.children) || 0);
            }, 0);
            const activeGuests = (booking.guests || []).filter((g) => !g.is_cancelled).length;
            // 只有在已同步房況 (有 capacity) 且 guest 數已填的情況下才比, 避免空空跳警示
            const capacityShort = roomCapacity > 0 && activeGuests > 0 && roomCapacity < activeGuests;
            return (
              <>
                {noRooms && (
                  <Badge
                    variant="secondary"
                    className="bg-amber-100 text-amber-700 hover:bg-amber-200 border-transparent"
                    title="No hotel reservation yet — add one in the Hotel section"
                  >
                    ⚠ No rooms
                  </Badge>
                )}
                {noFlightTime && (
                  <Badge
                    variant="secondary"
                    className="bg-amber-100 text-amber-700 hover:bg-amber-200 border-transparent"
                    title="Flight time missing — need pickup + dropoff with times"
                  >
                    ⚠ No flight time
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
        </div>
        {!isNew && booking && (
          <div className="flex flex-wrap items-center gap-2">
            {booking.line_user_id && (booking.status === "draft" || booking.status === "open") && (
              <Button
                size="sm"
                disabled={sendingQuote}
                onClick={sendQuote}
                className="bg-purple-600 hover:bg-purple-700 text-white text-xs"
              >
                {sendingQuote ? "送出中..." : "確認報價"}
              </Button>
            )}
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
            <Button
              variant="ghost"
              size="sm"
              className="text-red-400 hover:text-red-600 hover:bg-red-50"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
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

      {/* Tabs — only show after booking is saved */}
      {!isNew && booking && (
        <Tabs defaultValue="orders" className="space-y-4">
          <TabsList>
            <TabsTrigger value="orders" className="flex items-center gap-1.5">
              <ClipboardList className="h-3.5 w-3.5" />Orders
            </TabsTrigger>
            <TabsTrigger value="folio" className="flex items-center gap-1.5">
              <Receipt className="h-3.5 w-3.5" />Folio
            </TabsTrigger>
          </TabsList>
          <TabsContent value="orders">
            <OrdersTab booking={booking} onRefresh={fetchBooking} />
          </TabsContent>
          <TabsContent value="folio">
            <FolioTab booking={booking} onRefresh={fetchBooking} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
