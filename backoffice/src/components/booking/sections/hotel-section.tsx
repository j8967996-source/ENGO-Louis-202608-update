"use client";

import { useEffect, useState, useCallback } from "react";
import { BedDouble, Trash2, RefreshCw } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatDateTime } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";

interface Reservation {
  id: string;
  cloudbed_reservation_id: string;
  reservation_data: any;
  last_synced_at: string | null;
}

export function HotelSection({
  bookingId,
  onChange,
  bookingStartDate,
  bookingEndDate,
  validStartDate,
  validEndDate,
}: {
  bookingId: string;
  onChange?: () => void;
  bookingStartDate?: string;
  bookingEndDate?: string;
  // 判斷 stay 是否越界用. 沒給就 fallback 到 booking 範圍.
  // 父層會把 flight 提早/延後的日期合併進來, 客人若提前到我們代訂的住宿就不會誤判越界
  validStartDate?: string;
  validEndDate?: string;
}) {
  const supabase = createClient();
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [newResId, setNewResId] = useState("");
  const [adding, setAdding] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [viewMode, setViewMode] = useState<"list" | "detail">("list");
  const [configured, setConfigured] = useState<boolean | null>(null);
  // propertyID -> 飯店名稱 後備對照 (有些舊同步只存了 propertyID 沒帶 propertyName)
  const [propMap, setPropMap] = useState<Record<string, string>>({});

  // 顯示用: 優先 reservation_data 的 propertyName, 沒有就用 propertyID 查主檔
  const hotelName = (d: any) => d?.propertyName || propMap[String(d?.propertyID)] || "Hotel";

  const fetchReservations = useCallback(async () => {
    const { data } = await supabase
      .from("hotel_reservations")
      .select("*")
      .eq("booking_id", bookingId)
      .order("created_at");
    setReservations((data as Reservation[]) || []);
  }, [bookingId]);

  useEffect(() => { fetchReservations(); }, [fetchReservations]);

  // Check if Cloudbeds is configured
  useEffect(() => {
    fetch("/api/cloudbeds?action=getConfig")
      .then((r) => r.json())
      .then((d) => setConfigured(d.configured))
      .catch(() => setConfigured(false));
  }, []);

  // 載入 propertyID -> 名稱 對照 (給沒帶 propertyName 的舊資料當後備)
  useEffect(() => {
    supabase.from("hotel_properties").select("name, cloudbeds_property_id").then(({ data }) => {
      const m: Record<string, string> = {};
      (data || []).forEach((h: any) => { if (h.cloudbeds_property_id) m[String(h.cloudbeds_property_id)] = h.name; });
      setPropMap(m);
    });
  }, [supabase]);

  useEffect(() => {
    if (reservations.some((r) => r.reservation_data)) setViewMode("detail");
  }, [reservations.length]);

  async function addReservation() {
    if (!newResId.trim()) return;
    setAdding(true);
    const { data: inserted, error } = await supabase.from("hotel_reservations").insert({
      booking_id: bookingId,
      cloudbed_reservation_id: newResId.trim(),
    }).select("id").single();
    if (error) {
      toast.error(error.message);
      setAdding(false);
      return;
    }
    setNewResId("");
    // Auto-sync from Cloudbeds
    try {
      const res = await fetch("/api/cloudbeds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "syncReservation",
          reservationId: newResId.trim(),
          hotelReservationId: inserted.id,
        }),
      });
      const data = await res.json();
      if (data.error) toast.error(`Added but sync failed: ${data.error}`);
      else toast.success("Reservation added & synced");
    } catch (e) {
      console.error("[hotel-section] Cloudbeds sync failed:", e);
      toast.error("Added but sync failed");
    }
    fetchReservations();
    onChange?.();
    setAdding(false);
  }

  async function removeReservation(id: string) {
    if (!confirm("Remove this reservation?")) return;
    await supabase.from("hotel_reservations").delete().eq("id", id);
    fetchReservations();
    onChange?.();
  }

  async function syncOne(reservation: Reservation) {
    setSyncing(true);
    try {
      const res = await fetch("/api/cloudbeds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "syncReservation",
          reservationId: reservation.cloudbed_reservation_id,
          hotelReservationId: reservation.id,
        }),
      });
      const data = await res.json();
      if (data.error) {
        toast.error(data.error);
      } else {
        toast.success("Synced successfully");
        fetchReservations();
      }
    } catch (err: any) {
      toast.error(err.message || "Sync failed");
    }
    setSyncing(false);
  }

  async function syncAll() {
    setSyncing(true);
    try {
      const res = await fetch("/api/cloudbeds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "syncAll", bookingId }),
      });
      const data = await res.json();
      if (data.error) {
        toast.error(data.error);
      } else {
        const failed = (data.results || []).filter((r: any) => !r.success);
        if (failed.length > 0) {
          toast.error(`${failed.length} reservation(s) failed to sync`);
        } else {
          toast.success("All reservations synced");
        }
        fetchReservations();
      }
    } catch (err: any) {
      toast.error(err.message || "Sync failed");
    }
    setSyncing(false);
  }

  function getStatusColor(status: string) {
    switch (status?.toLowerCase()) {
      case "confirmed": return "bg-green-100 text-green-700";
      case "checked_in": case "in_house": return "bg-blue-100 text-blue-700";
      case "checked_out": return "bg-gray-100 text-gray-600";
      case "canceled": case "cancelled": return "bg-red-100 text-red-700";
      case "no_show": return "bg-amber-100 text-amber-700";
      default: return "bg-gray-100 text-gray-600";
    }
  }

  return (
    <div className="rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
      <div className="flex items-center justify-between border-b border-[#e5e7eb] px-5 py-3">
        <div className="flex items-center gap-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#111827]"><BedDouble className="h-4 w-4 text-[#74a2b4]" />Hotel Reservations</h3>
          {configured === false && (
            <span className="text-[10px] text-amber-600">Cloudbeds not configured</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {configured && reservations.length > 0 && (
            <button
              onClick={syncAll}
              disabled={syncing}
              className="rounded-md border border-[#74a2b4] px-3 py-1.5 text-xs font-medium text-[#74a2b4] hover:bg-[#74a2b4]/10 disabled:opacity-50"
            >
              {syncing ? "Syncing..." : "Sync All"}
            </button>
          )}
          <div className="flex gap-1 rounded-md border border-[#e5e7eb] p-0.5">
            <button
              onClick={() => setViewMode("list")}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                viewMode === "list" ? "bg-[#74a2b4] text-white" : "text-[#6b7280] hover:text-[#111827]"
              }`}
            >
              IDs
            </button>
            <button
              onClick={() => setViewMode("detail")}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                viewMode === "detail" ? "bg-[#74a2b4] text-white" : "text-[#6b7280] hover:text-[#111827]"
              }`}
            >
              Detail
            </button>
          </div>
        </div>
      </div>

      {viewMode === "list" ? (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cloudbeds Reservation ID</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last Synced</TableHead>
                <TableHead className="w-[140px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {reservations.length === 0 ? (
                <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">No reservations</TableCell></TableRow>
              ) : reservations.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono text-sm">{r.cloudbed_reservation_id}</TableCell>
                  <TableCell>
                    {r.reservation_data?.status ? (
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${getStatusColor(r.reservation_data.status)}`}>
                        {r.reservation_data.status}
                      </span>
                    ) : (
                      <span className="text-xs text-[#9ca3af]">Not synced</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-[#6b7280]">
                    {formatDateTime(r.last_synced_at)}
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-2">
                      {configured && (
                        <button onClick={() => syncOne(r)} disabled={syncing} title="Sync" className="text-[#74a2b4] hover:text-[#628d9e] disabled:opacity-50">
                          <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
                        </button>
                      )}
                      <button onClick={() => removeReservation(r.id)} className="text-[#d1d5db] hover:text-red-500 transition-colors">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="flex items-center gap-2 border-t border-[#e5e7eb] px-5 py-3">
            <Input
              placeholder="Enter Cloudbeds Reservation ID"
              value={newResId}
              onChange={(e) => setNewResId(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addReservation()}
              className="max-w-xs"
            />
            <button onClick={addReservation} disabled={adding} className="rounded-md bg-[#74a2b4] px-3 py-2 text-xs font-medium text-white hover:bg-[#628d9e] disabled:opacity-50">
              Add
            </button>
          </div>
        </>
      ) : (
        <div className="p-4">
          {reservations.length === 0 ? (
            <div className="text-center text-sm text-muted-foreground py-4">No reservations</div>
          ) : (
            <div className="space-y-3">
              {reservations.map((r) => {
                const d = r.reservation_data || {};
                return (
                  <div key={r.id} className="rounded-lg border border-[#e5e7eb] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                      <div>
                        <div className="text-sm font-semibold text-[#111827]">{hotelName(d)}</div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="font-mono text-[11px] text-[#9ca3af]">{r.cloudbed_reservation_id}</span>
                          {d.status && (
                            <span className={`inline-flex rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${getStatusColor(d.status)}`}>
                              {d.status}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {configured && (
                          <button onClick={() => syncOne(r)} disabled={syncing} title="Sync" className="text-[#74a2b4] hover:text-[#628d9e] disabled:opacity-50">
                            <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
                          </button>
                        )}
                        <span className="text-[10px] text-[#9ca3af]">
                          {r.last_synced_at ? `Synced: ${formatDateTime(r.last_synced_at)}` : "Not synced"}
                        </span>
                      </div>
                    </div>
                    {d.guestName || d.startDate ? (
                      <div className="space-y-2">
                        <div className="space-y-1.5 text-xs text-[#6b7280]">
                          {d.guestName && (
                            <div><span className="font-medium text-[#111827]">Guest:</span> {d.guestName}</div>
                          )}
                          {d.adults != null && (
                            <div><span className="font-medium text-[#111827]">Guests:</span> {d.adults} adult{d.adults > 1 ? "s" : ""}{d.children ? `, ${d.children} child` : ""}</div>
                          )}
                          {d.startDate && d.endDate && (() => {
                            // 訂房日期超出有效範圍 → 標紅警示
                            // 有效範圍 = booking 日期, 但若有 flight 提早到/延後走, 父層會把日期擴展進 valid*
                            const checkStart = validStartDate || bookingStartDate;
                            const checkEnd = validEndDate || bookingEndDate;
                            const outOfRange =
                              checkStart && checkEnd &&
                              (d.startDate < checkStart || d.endDate > checkEnd);
                            return (
                              <div className="flex items-center gap-2 flex-wrap">
                                <div className={`flex items-center gap-1.5 rounded-full border px-3 py-1 w-fit ${
                                  outOfRange
                                    ? "border-red-300 bg-red-50"
                                    : "border-[#74a2b4]/40 bg-[#74a2b4]/8"
                                }`}>
                                  <BedDouble className={`h-4 w-4 shrink-0 ${outOfRange ? "text-red-600" : "text-[#74a2b4]"}`} />
                                  <span className={`text-xs font-semibold uppercase tracking-wide ${outOfRange ? "text-red-600" : "text-[#74a2b4]"}`}>Stay</span>
                                  <span className="text-sm font-semibold text-[#111827] whitespace-nowrap">{d.startDate} ~ {d.endDate}</span>
                                </div>
                                {outOfRange && (
                                  <span className="text-[11px] text-red-600" title={`Booking 是 ${bookingStartDate} ~ ${bookingEndDate}`}>
                                    ⚠ 超出訂單日期 ({bookingStartDate} ~ {bookingEndDate})
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                        {Array.isArray(d.assigned) && d.assigned.length > 0 && (
                          <div className="rounded-md border border-[#e5e7eb] overflow-hidden">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="bg-[#f9fafb] border-b border-[#e5e7eb]">
                                  <th className="px-3 py-1.5 text-left font-medium text-[#6b7280]">Room</th>
                                  <th className="px-3 py-1.5 text-left font-medium text-[#6b7280]">Type</th>
                                  <th className="px-3 py-1.5 text-left font-medium text-[#6b7280]">Dates</th>
                                </tr>
                              </thead>
                              <tbody>
                                {d.assigned.map((a: any, i: number) => (
                                  <tr key={i} className="border-b border-[#f3f4f6] last:border-0">
                                    <td className="px-3 py-1.5 font-medium text-[#111827]">{a.roomName || "-"}</td>
                                    <td className="px-3 py-1.5 text-[#6b7280]">{a.roomTypeName || "-"}</td>
                                    <td className="px-3 py-1.5 text-[#6b7280]">{a.startDate} ~ {a.endDate}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-xs text-muted-foreground">
                        No data synced yet.{configured ? " Click Sync to fetch from Cloudbeds." : " Configure Cloudbeds API first."}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
