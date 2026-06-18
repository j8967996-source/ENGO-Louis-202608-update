"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import { useUnsavedWarning } from "@/hooks/use-unsaved-warning";
import { checkGuideConflicts, formatConflicts } from "@/lib/guide-conflicts";
import { naturalSortByCode } from "@/lib/natural-sort";
import { Trash2, Users, CalendarDays, BedDouble, AlertTriangle, PlaneLanding, PlaneTakeoff, StickyNote, Wallet, Cake, CheckCircle2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useUserMap } from "@/lib/use-user-map";
import { formatDateTime } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { DatePicker } from "@/components/ui/date-picker";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { useRole } from "@/components/role-provider";
import { can } from "@/lib/permissions";
import { HttGroupSection } from "@/components/booking/htt-group-section";

interface GroupData {
  id: string;
  group_number: string;
  start_date: string;
  end_date: string;
  tour_type_id: string;
  notes: string | null;
  max_guests: number | null;
  tour_types: { id: string; code: string; name: string } | null;
  group_guides: { id: string; guide_id: string; role: string; guides: { id: string; name: string; calendar_color: string } }[];
  updated_at?: string | null;
  updated_by?: string | null;
}

interface GuestRow {
  id: string;
  name_en: string;
  name_zh: string | null;
  age: number | null;
  birthday: string | null;
  gender: string | null;
}

interface HotelReservation {
  id: string;
  cloudbed_reservation_id: string;
  reservation_data: any;
}

interface BookingSummary {
  id: string;
  booking_number: string;
  representative_name: string;
  representative_contact: string | null;
  special_notes: string | null;
  start_date: string;
  end_date: string;
  is_custom: boolean;
  custom_type: string | null;
  status: string;
  guest_count: number;
  balance: number;
  revenue: number;
  payment: number;
  flights: { type: string; flight_date: string; flight_time: string | null; departure_airport: string; arrival_airport: string }[];
  guests: GuestRow[];
  hotelReservations: HotelReservation[];
}

interface TourType { id: string; code: string; name: string; }
interface Guide { id: string; name: string; role: string; calendar_color: string; }

export default function GroupDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const isNew = id === "new";
  const supabase = createClient();
  const role = useRole();

  const [group, setGroup] = useState<GroupData | null>(null);
  const { nameOf } = useUserMap();
  const [bookings, setBookings] = useState<BookingSummary[]>([]);
  const [tourTypes, setTourTypes] = useState<TourType[]>([]);
  const [guides, setGuides] = useState<Guide[]>([]);
  // propertyID -> 飯店名稱 後備對照 (舊同步可能只存 propertyID 沒帶 propertyName)
  const [propMap, setPropMap] = useState<Record<string, string>>({});
  const hotelName = (d: any) => d?.propertyName || propMap[String(d?.propertyID)] || "Hotel";
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Quick payment
  const [paymentTarget, setPaymentTarget] = useState<BookingSummary | null>(null);
  const [paymentTxCodes, setPaymentTxCodes] = useState<{ id: string; code: string; name: string }[]>([]);
  const [paymentForm, setPaymentForm] = useState({ transaction_code_id: "", amount: "", reference_number: "", description: "", payment_date: "" });
  const [paymentSaving, setPaymentSaving] = useState(false);
  const [paymentKey, setPaymentKey] = useState(0);

  const [optionsLoaded, setOptionsLoaded] = useState(false);
  const [form, setForm] = useState({
    start_date: "", end_date: "", tour_type_id: "", notes: "", max_guests: "" as string,
  });
  const [selectedGuides, setSelectedGuides] = useState<string[]>([]);
  const [selectedHelpers, setSelectedHelpers] = useState<string[]>([]);

  // 載入 propertyID -> 名稱 對照 (給沒帶 propertyName 的舊資料當後備)
  useEffect(() => {
    supabase.from("hotel_properties").select("name, cloudbeds_property_id").then(({ data }) => {
      const m: Record<string, string> = {};
      (data || []).forEach((h: any) => { if (h.cloudbeds_property_id) m[String(h.cloudbeds_property_id)] = h.name; });
      setPropMap(m);
    });
  }, [supabase]);

  useEffect(() => {
    Promise.all([
      supabase.from("tour_types").select("id, code, name").eq("active", true).order("code"),
      supabase.from("guides").select("id, name, role, calendar_color").eq("active", true).order("name"),
      supabase.from("transaction_codes").select("id, code, name, type").eq("active", true).eq("type", "payment").order("code"),
    ]).then(([ttRes, gRes, txRes]) => {
      setTourTypes(naturalSortByCode(ttRes.data || []));
      setGuides(gRes.data || []);
      setPaymentTxCodes(txRes.data || []);
      setOptionsLoaded(true);
    });
    if (!isNew) fetchGroup();
  }, [id]);

  function openQuickPayment(b: BookingSummary) {
    setPaymentTarget(b);
    setPaymentForm({ transaction_code_id: "", amount: String(b.balance), reference_number: "", description: "", payment_date: new Date().toISOString().slice(0, 10) });
    setPaymentKey((k) => k + 1);
  }

  async function handleQuickPayment() {
    if (!paymentTarget) return;
    const amt = parseFloat(paymentForm.amount);
    if (!amt || amt <= 0) { toast.error("Invalid amount"); return; }
    if (!paymentForm.transaction_code_id) { toast.error("Please select payment method"); return; }
    if (!paymentForm.reference_number?.trim()) { toast.error("Payment Ref is required"); return; }
    if (!paymentForm.payment_date) { toast.error("Payment Date is required"); return; }
    // 有 confirm 權限 (admin / accountant) → 直接過帳;
    // 沒權限 (tour_guide / cs) → 寫 on_hold, 等會計到 booking 詳情按 Confirm
    const isConfirmer = can(role, "folio.confirm");
    setPaymentSaving(true);
    const { error } = await supabase.from("folio_lines").insert({
      booking_id: paymentTarget.id,
      type: "payment",
      amount: amt,
      status: isConfirmer ? "posted" : "on_hold",
      posted_at: isConfirmer ? new Date().toISOString() : null,
      transaction_code_id: paymentForm.transaction_code_id,
      reference_number: paymentForm.reference_number || null,
      description: paymentForm.description || null,
      payment_date: paymentForm.payment_date || null,
    });
    if (error) toast.error(error.message);
    else {
      toast.success(isConfirmer ? "Payment posted" : "已提交, 等會計確認");
      setPaymentTarget(null);
      fetchGroup();
    }
    setPaymentSaving(false);
  }

  async function fetchGroup() {
    setLoading(true);
    const { data, error } = await supabase
      .from("groups")
      .select("*, tour_types(id, code, name), group_guides(id, guide_id, role, guides(id, name, calendar_color))")
      .eq("id", id)
      .single();
    if (error) { toast.error("Group not found"); setLoading(false); return; }
    const g = data as unknown as GroupData;
    setGroup(g);
    setForm({
      start_date: g.start_date,
      end_date: g.end_date,
      tour_type_id: g.tour_type_id,
      notes: g.notes || "",
      max_guests: g.max_guests != null ? String(g.max_guests) : "",
    });
    setSelectedGuides(g.group_guides?.filter((gg) => gg.role === "guide").map((gg) => gg.guide_id) || []);
    setSelectedHelpers(g.group_guides?.filter((gg) => gg.role === "helper").map((gg) => gg.guide_id) || []);
    setLoading(false);
    fetchBookings(g.id);
  }

  async function fetchBookings(groupId: string) {
    const { data: bks } = await supabase
      .from("bookings")
      .select("id, booking_number, representative_name, representative_contact, special_notes, start_date, end_date, is_custom, custom_type, status")
      .eq("group_id", groupId)
      .order("start_date");

    if (!bks || bks.length === 0) { setBookings([]); return; }

    // 一次撈完所有 booking 的 guests / flights / folio / hotels (避免 N+1)
    const ids = bks.map((b) => b.id);
    const [guestRes, flightRes, folioRes, hotelRes] = await Promise.all([
      supabase.from("guests").select("id, booking_id, name_en, name_zh, age, birthday, gender").in("booking_id", ids).eq("is_cancelled", false).order("name_en"),
      supabase.from("flights").select("booking_id, type, flight_date, flight_time, departure_airport, arrival_airport").in("booking_id", ids).order("flight_date"),
      supabase.from("folio_lines").select("booking_id, type, amount, status").in("booking_id", ids).eq("status", "posted"),
      supabase.from("hotel_reservations").select("id, booking_id, cloudbed_reservation_id, reservation_data").in("booking_id", ids),
    ]);

    // Client 端把資料 group by booking_id
    const guestsByBk = new Map<string, GuestRow[]>();
    for (const g of (guestRes.data as any[]) || []) {
      const arr = guestsByBk.get(g.booking_id) || [];
      arr.push(g);
      guestsByBk.set(g.booking_id, arr);
    }
    const flightsByBk = new Map<string, any[]>();
    for (const f of (flightRes.data as any[]) || []) {
      const arr = flightsByBk.get(f.booking_id) || [];
      arr.push(f);
      flightsByBk.set(f.booking_id, arr);
    }
    const folioByBk = new Map<string, any[]>();
    for (const f of (folioRes.data as any[]) || []) {
      const arr = folioByBk.get(f.booking_id) || [];
      arr.push(f);
      folioByBk.set(f.booking_id, arr);
    }
    const hotelByBk = new Map<string, HotelReservation[]>();
    for (const h of (hotelRes.data as any[]) || []) {
      const arr = hotelByBk.get(h.booking_id) || [];
      arr.push(h);
      hotelByBk.set(h.booking_id, arr);
    }

    const summaries: BookingSummary[] = bks.map((b) => {
      const folio = folioByBk.get(b.id) || [];
      const revenue = folio.filter((f) => f.type === "revenue").reduce((s, f) => s + Number(f.amount), 0);
      const payment = folio.filter((f) => f.type === "payment" || f.type === "refund").reduce((s, f) => s + Number(f.amount), 0);
      const guests = guestsByBk.get(b.id) || [];
      return {
        ...b,
        guest_count: guests.length,
        balance: revenue - payment,
        revenue,
        payment,
        flights: flightsByBk.get(b.id) || [],
        guests,
        hotelReservations: hotelByBk.get(b.id) || [],
      };
    });
    setBookings(summaries);
  }

  // Dirty 偵測 (給 useUnsavedWarning 用)
  const initialSnapshot = useMemo(
    () =>
      JSON.stringify({
        form: {
          start_date: group?.start_date || "",
          end_date: group?.end_date || "",
          tour_type_id: group?.tour_type_id || "",
          notes: group?.notes || "",
        },
        guides: group?.group_guides?.filter((g) => g.role === "guide").map((g) => g.guide_id).sort() || [],
        helpers: group?.group_guides?.filter((g) => g.role === "helper").map((g) => g.guide_id).sort() || [],
      }),
    [group]
  );
  const currentSnapshot = JSON.stringify({
    form,
    guides: [...selectedGuides].sort(),
    helpers: [...selectedHelpers].sort(),
  });
  useUnsavedWarning(!saving && initialSnapshot !== currentSnapshot);

  async function handleSave() {
    if (!form.start_date || !form.end_date || !form.tour_type_id) {
      toast.error("Fill required fields"); return;
    }
    if (form.end_date < form.start_date) {
      toast.error("End date cannot be before start date"); return;
    }

    // 導遊衝突檢查 (排除自己這團 + 團底下的 booking)
    const allGuideIds = [...selectedGuides, ...selectedHelpers];
    if (allGuideIds.length > 0) {
      const conflicts = await checkGuideConflicts(
        supabase,
        allGuideIds,
        form.start_date,
        form.end_date,
        undefined,
        group?.id
      );
      if (conflicts.length > 0) {
        const ok = window.confirm(
          `以下導遊在這段時間有衝突, 還是要存嗎?\n\n${formatConflicts(conflicts)}`
        );
        if (!ok) return;
      }
    }

    setSaving(true);

    // created_by/updated_by 改由 DB trigger 用 auth.uid() 自動填 (audit-fields migration)
    // Max Guests 留空時預設為 22（公司標準併團人數上限）
    const maxGuestsNum = form.max_guests.trim() === "" ? 22 : parseInt(form.max_guests, 10);
    if (isNaN(maxGuestsNum) || maxGuestsNum < 1) {
      toast.error("Max Guests 必須是正整數"); setSaving(false); return;
    }
    const payload = {
      start_date: form.start_date,
      end_date: form.end_date,
      tour_type_id: form.tour_type_id,
      notes: form.notes || null,
      max_guests: maxGuestsNum,
    };
    let groupId = group?.id;

    if (isNew) {
      const [yy, mm, dd] = form.start_date.split("-");
      const prefix = `GR-${yy.slice(2)}${mm}${dd}`;
      const tourTypeCode = tourTypes.find((t) => t.id === form.tour_type_id)?.code || "GRP";
      const group_number = `${prefix}-${tourTypeCode}`;
      const { data, error } = await supabase.from("groups").insert({ ...payload, group_number }).select("id").single();
      if (error) { toast.error(error.message); setSaving(false); return; }
      groupId = data.id;
    } else {
      const { error } = await supabase.from("groups").update(payload).eq("id", groupId);
      if (error) { toast.error(error.message); setSaving(false); return; }
    }

    // Sync guides
    await supabase.from("group_guides").delete().eq("group_id", groupId!);
    const rows = [
      ...selectedGuides.map((gid) => ({ group_id: groupId!, guide_id: gid, role: "guide" })),
      ...selectedHelpers.map((gid) => ({ group_id: groupId!, guide_id: gid, role: "helper" })),
    ];
    if (rows.length > 0) await supabase.from("group_guides").insert(rows);

    toast.success(isNew ? "Group created" : "Group updated");
    if (isNew) router.push(`/groups/${groupId}`);
    else fetchGroup();
    setSaving(false);
  }

  async function handleDelete() {
    if (!can(role, "group.delete")) return;
    setDeleting(true);
    const { error } = await supabase.from("groups").delete().eq("id", id);
    if (error) {
      toast.error(error.message);
      setDeleting(false);
    } else {
      toast.success("Group deleted");
      router.replace("/groups");
    }
  }

  if (loading) return <div className="p-8 text-center text-muted-foreground">Loading...</div>;

  const guideOptions = guides.filter((g) => g.role === "guide");
  const helperOptions = guides.filter((g) => g.role === "helper");

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <a href="/groups" className="text-sm text-[#6b7280] hover:text-[#111827]">&larr; Groups</a>
          <span className="text-[#e5e7eb]">/</span>
          <div className="flex flex-col">
            <h1 className="text-lg font-semibold text-[#111827]">{isNew ? "New Group" : group?.group_number}</h1>
            {!isNew && group?.updated_at && (() => {
              const editor = nameOf(group.updated_by);
              return (
                <span className="text-[10px] text-[#9ca3af]" title={formatDateTime(group.updated_at)}>
                  Last updated {formatDateTime(group.updated_at)}
                  {editor ? ` by ${editor}` : ""}
                </span>
              );
            })()}
          </div>
        </div>
        {!isNew && group && can(role, "group.delete") && (
          <Button variant="ghost" size="sm" className="text-red-400 hover:text-red-600 hover:bg-red-50" onClick={() => setDeleteOpen(true)}>
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Delete {group?.group_number}?</DialogTitle></DialogHeader>
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>This action cannot be undone.</p>
            {bookings.length > 0 && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-700">
                ⚠ 此團底下有 {bookings.length} 筆訂單, 刪除後這些訂單會 unlink。
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Header form */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white p-5 shadow-sm shadow-black/[0.03]">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[3fr_2fr]">
          {/* === LEFT: 3 rows of form fields === */}
          <div className="space-y-4">
            {/* Row 1: Start Date | End Date */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-[#6b7280]">Start Date *</Label>
                <DatePicker value={form.start_date} onChange={(v) => setForm((p) => ({ ...p, start_date: v }))} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-[#6b7280]">End Date *</Label>
                <DatePicker value={form.end_date} onChange={(v) => setForm((p) => ({ ...p, end_date: v }))} defaultMonth={form.start_date} />
              </div>
            </div>

            {/* Row 2: Tour Type | Max Guests */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5 min-w-0">
                <Label className="text-xs font-medium text-[#6b7280]">Tour Type *</Label>
                <Select value={optionsLoaded ? form.tour_type_id : undefined} onValueChange={(v) => setForm((p) => ({ ...p, tour_type_id: v ?? "" }))}>
                  <SelectTrigger className="w-full">
                    <span data-slot="select-value" className="block flex-1 min-w-0 truncate text-left text-sm">
                      {form.tour_type_id && optionsLoaded
                        ? (() => { const t = tourTypes.find((x) => x.id === form.tour_type_id); return t ? `${t.code} - ${t.name}` : null; })()
                        : <span className="text-muted-foreground">{optionsLoaded ? "Select..." : "Loading..."}</span>}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    {tourTypes.map((t) => (<SelectItem key={t.id} value={t.id}>{t.code} - {t.name}</SelectItem>))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-[#6b7280]">Max Guests</Label>
                <Input
                  type="number"
                  min={1}
                  value={form.max_guests}
                  onChange={(e) => setForm((p) => ({ ...p, max_guests: e.target.value }))}
                  placeholder="留空 = 22"
                />
              </div>
            </div>

            {/* Row 3: Guides | Helpers */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-[#6b7280]">Guides</Label>
                <div className="flex flex-wrap gap-1.5">
                  {guideOptions.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setSelectedGuides((p) => p.includes(g.id) ? p.filter((x) => x !== g.id) : [...p, g.id])}
                      className={`inline-flex h-8 items-center rounded-full border px-4 text-sm font-medium transition-colors ${
                        selectedGuides.includes(g.id)
                          ? "border-transparent text-white"
                          : "border-[#e5e7eb] text-[#6b7280] hover:border-[#74a2b4]/50"
                      }`}
                      style={selectedGuides.includes(g.id) ? { backgroundColor: g.calendar_color } : undefined}
                    >
                      {g.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-[#6b7280]">Helpers</Label>
                <div className="flex flex-wrap gap-1.5">
                  {helperOptions.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setSelectedHelpers((p) => p.includes(g.id) ? p.filter((x) => x !== g.id) : [...p, g.id])}
                      className={`inline-flex h-8 items-center rounded-full border px-4 text-sm font-medium transition-colors ${
                        selectedHelpers.includes(g.id)
                          ? "border-transparent text-white"
                          : "border-[#e5e7eb] text-[#6b7280] hover:border-[#74a2b4]/50"
                      }`}
                      style={selectedHelpers.includes(g.id) ? { backgroundColor: g.calendar_color } : undefined}
                    >
                      {g.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* === RIGHT: Notes column === */}
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-[#6b7280]">Notes</Label>
            <Textarea
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              rows={7}
            />
          </div>
        </div>
        <div className="mt-6 flex justify-end">
          <button onClick={handleSave} disabled={saving} className="rounded-lg bg-[#74a2b4] px-5 py-2 text-sm font-medium text-white shadow-sm hover:bg-[#628d9e] disabled:opacity-50">
            {saving ? "Saving..." : isNew ? "Create Group" : "Save Changes"}
          </button>
        </div>
      </div>

      {/* HTT 整團出海訂單 */}
      {!isNew && group && (
        <HttGroupSection
          group={group}
          bookings={bookings.map((b) => ({
            id: b.id,
            booking_number: b.booking_number,
            representative_name: b.representative_name,
            guest_count: b.guest_count,
            guests: b.guests.map((g) => ({ id: g.id, name_en: g.name_en, age: g.age, gender: g.gender })),
          }))}
        />
      )}

      {/* Tabs */}
      {!isNew && group && (
        <Tabs defaultValue="guests" className="space-y-4">
          <TabsList className="rounded-xl bg-[#f3f4f6] p-1">
            <TabsTrigger value="guests" className="flex items-center gap-1.5 rounded-lg px-5 py-2 text-sm font-medium text-[#6b7280] data-[state=active]:bg-white data-[state=active]:text-[#111827] data-[state=active]:shadow-sm">
              <Users className="h-3.5 w-3.5" /> Guest Summary
            </TabsTrigger>
            <TabsTrigger value="itinerary" className="flex items-center gap-1.5 rounded-lg px-5 py-2 text-sm font-medium text-[#6b7280] data-[state=active]:bg-white data-[state=active]:text-[#111827] data-[state=active]:shadow-sm">
              <CalendarDays className="h-3.5 w-3.5" /> Itinerary Summary
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: Guest Summary */}
          <TabsContent value="guests">
            {(() => {
              // Calculate nights from group dates
              const nights: string[] = [];
              if (group.start_date && group.end_date) {
                const d = new Date(group.start_date);
                const end = new Date(group.end_date);
                while (d < end) {
                  nights.push(d.toISOString().slice(0, 10));
                  d.setDate(d.getDate() + 1);
                }
              }
              const totalCols = 3 + nights.length; // #, EN, ZH, Age, Birthday + nights
              return (
                <div className="space-y-3">
                  {bookings.length === 0 ? (
                    <div className="rounded-xl border border-[#e5e7eb] bg-white p-8 text-center text-sm text-muted-foreground">No bookings in this group</div>
                  ) : bookings.map((b) => {
                    const pickup = b.flights.find((f) => f.type === "pickup");
                    const dropoff = b.flights.find((f) => f.type === "dropoff");
                    const isFlightOutOfRange = (f: typeof pickup, type: "pickup" | "dropoff") => {
                      if (!f || !group.start_date || !group.end_date) return false;
                      const fDate = f.flight_date;
                      if (type === "pickup") return fDate < group.start_date || fDate > group.end_date;
                      if (type === "dropoff") return fDate < group.start_date || fDate > group.end_date;
                      return false;
                    };
                    // 航班小卡: 標籤 / 時間(粗體) / 航線 三層分開, 好閱讀
                    const renderFlight = (f: typeof pickup, type: "pickup" | "dropoff") => {
                      if (!f) return null;
                      const out = isFlightOutOfRange(f, type);
                      const Icon = type === "pickup" ? PlaneLanding : PlaneTakeoff;
                      return (
                        <div className={`rounded-md border px-2.5 py-1 leading-tight ${out ? "border-orange-200 bg-orange-50" : "border-sky-200 bg-sky-50"}`}>
                          <div className={`flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide ${out ? "text-orange-600" : "text-[#0284c7]"}`}>
                            <Icon className="h-3 w-3" />{type === "pickup" ? "Arrival" : "Departure"}
                          </div>
                          <div className="text-[#374151]">
                            <span className="text-sm font-bold tabular-nums">{f.flight_time ? f.flight_time.slice(0, 5) : "--:--"}</span>
                            <span className="ml-1.5 text-[11px] text-[#6b7280] tabular-nums">{f.flight_date}</span>
                          </div>
                          <div className="text-[10px] font-medium tracking-wider text-[#6b7280]">{f.departure_airport} → {f.arrival_airport}</div>
                        </div>
                      );
                    };
                    return (
                      <div key={b.id} className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
                        {/* Booking header */}
                        <div className="border-b border-[#e5e7eb] bg-[#f9fafb] px-4 py-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-3">
                            <a href={`/bookings/${b.id}?from=group`} className="text-sm font-semibold text-[#74a2b4] hover:underline">{b.booking_number}</a>
                            {(() => {
                              if (b.status === "cancelled") return null;
                              const isDayTour = b.is_custom && b.custom_type === "day_tour";
                              if (isDayTour) return null;
                              const noRoom = (b.hotelReservations?.length || 0) === 0;
                              const noFlight = (b.flights || []).filter((f) => f.flight_time).length < 2;
                              if (!noRoom && !noFlight) return null;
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
                            <span className="text-sm font-bold text-[#111827]">{b.representative_name}</span>
                            {b.representative_contact && <span className="text-sm text-[#6b7280]">{b.representative_contact}</span>}
                            <span className="rounded-full bg-[#e5e7eb] px-2 py-0.5 text-xs text-[#6b7280]">{b.guest_count} pax</span>
                          </div>
                          <div className="flex items-center gap-4">
                            <div className="flex items-center gap-2">
                              {renderFlight(pickup, "pickup")}
                              {renderFlight(dropoff, "dropoff")}
                            </div>
                            {b.revenue === 0 && b.payment === 0 ? null : b.balance > 0 ? (
                              (() => {
                                const inner = (
                                  <>
                                    <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-orange-600">
                                      <Wallet className="h-3 w-3" />Balance
                                    </div>
                                    <div className="text-sm font-bold tabular-nums text-orange-700">${b.balance.toLocaleString()}</div>
                                    <div className="text-[10px] font-medium tracking-wider text-orange-500">Unpaid</div>
                                  </>
                                );
                                return can(role, "folio.add") ? (
                                  <button onClick={() => openQuickPayment(b)} className="rounded-md border border-orange-200 bg-orange-50 px-2.5 py-1 text-left leading-tight hover:bg-orange-100 transition-colors">
                                    {inner}
                                  </button>
                                ) : (
                                  <div className="rounded-md border border-orange-200 bg-orange-50 px-2.5 py-1 leading-tight">{inner}</div>
                                );
                              })()
                            ) : (
                              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 leading-tight">
                                <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-600">
                                  <CheckCircle2 className="h-3 w-3" />Paid
                                </div>
                                <div className="text-sm font-bold tabular-nums text-emerald-700">$0</div>
                                <div className="text-[10px] font-medium tracking-wider text-emerald-500">Settled</div>
                              </div>
                            )}
                          </div>
                          </div>
                          {b.special_notes && (
                            <div className="mt-2 flex items-start gap-1.5 text-xs text-[#6b7280]">
                              <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9ca3af]" />
                              <span>{b.special_notes}</span>
                            </div>
                          )}
                        </div>
                        {/* Guest table */}
                        <div className="overflow-x-auto">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="border-b border-[#e5e7eb] bg-[#fafafa]">
                                <th className="px-2 py-1.5 text-left text-xs font-medium text-[#6b7280] w-6">#</th>
                                <th className="px-2 py-1.5 text-left text-xs font-medium text-[#6b7280] w-36">English Name</th>
                                <th className="px-2 py-1.5 text-left text-xs font-medium text-[#6b7280] w-24">Chinese Name</th>
                                <th className="px-2 py-1.5 text-center text-xs font-medium text-[#6b7280] w-10">Sex</th>
                                <th className="px-2 py-1.5 text-center text-xs font-medium text-[#6b7280] w-10">Age</th>
                                <th className="px-2 py-1.5 text-left text-xs font-medium text-[#6b7280] w-24">Birthday</th>
                              </tr>
                            </thead>
                            <tbody>
                              {b.guests.length === 0 ? (
                                <tr><td colSpan={6} className="px-3 py-4 text-center text-xs text-muted-foreground">No guests added</td></tr>
                              ) : b.guests.map((g, idx) => (
                                <tr key={g.id} className={`border-b border-[#f3f4f6] ${idx % 2 === 0 ? "" : "bg-[#fafafa]"}`}>
                                  <td className="px-3 py-2 text-xs text-[#9ca3af]">{idx + 1}</td>
                                  <td className="px-3 py-2 font-medium">{g.name_en}</td>
                                  <td className="px-3 py-2 text-[#6b7280]">{g.name_zh || "-"}</td>
                                  <td className="px-3 py-2 text-center">
                                    {g.gender === "M"
                                      ? <span className="text-xs font-medium text-blue-500">M</span>
                                      : g.gender === "F"
                                      ? <span className="text-xs font-medium text-pink-400">F</span>
                                      : <span className="text-xs text-[#9ca3af]">-</span>}
                                  </td>
                                  <td className="px-3 py-2 text-center text-[#6b7280]">{g.age ?? "-"}</td>
                                  <td className="px-3 py-2 text-[#6b7280]">
                                    {g.birthday
                                      ? <span className="inline-flex items-center gap-1">{g.birthday}<Cake className="h-3 w-3 text-[#f59e0b]" /></span>
                                      : "-"}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {/* Hotel Reservations */}
                        {b.hotelReservations.some((hr) => hr.reservation_data?.assigned?.length) && (
                          <div className="border-t border-[#e5e7eb] px-4 py-3 space-y-2">
                            {b.hotelReservations.filter((hr) => hr.reservation_data?.assigned?.length).sort((a, b) => (a.reservation_data?.startDate || "").localeCompare(b.reservation_data?.startDate || "")).map((hr) => {
                              const d = hr.reservation_data;
                              return (
                                <div key={hr.id} className="flex items-start gap-3 rounded-lg border border-[#e5e7eb] bg-[#f9fafb] px-3 py-2">
                                  <BedDouble className="mt-0.5 h-4 w-4 shrink-0 text-[#74a2b4]" />
                                  <div className="min-w-0 flex-1 flex flex-col gap-1.5 md:flex-row md:items-start md:gap-4">
                                    {/* 左：飯店名 + 日期（桌機固定 260px，手機橫排）*/}
                                    <div className="flex flex-row items-center justify-between gap-2 md:w-[260px] md:shrink-0 md:flex-col md:items-start">
                                      <span className="text-xs font-semibold text-[#111827]">{hotelName(d)}</span>
                                      {d.startDate && d.endDate && (
                                        <span className="text-xs font-semibold text-[#334155] shrink-0">{d.startDate} ~ {d.endDate}</span>
                                      )}
                                    </div>
                                    {/* 右：房號 chips（桌機版左邊加分隔線）*/}
                                    <div className="flex flex-wrap gap-1 md:flex-1 md:border-l md:border-[#e5e7eb] md:pl-4">
                                      {d.assigned.map((a: any, i: number) => (
                                        <span key={i} className="rounded border border-[#cbd5e1] bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#334155]">
                                          {a.roomName}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </TabsContent>

          {/* Tab 2: Itinerary Summary */}
          <TabsContent value="itinerary">
            <ItinerarySummary bookings={bookings} groupStartDate={group.start_date} groupEndDate={group.end_date} />
          </TabsContent>
        </Tabs>
      )}

      {/* Quick Payment Dialog */}
      <Dialog open={!!paymentTarget} onOpenChange={(open) => { if (!open) setPaymentTarget(null); }}>
        <DialogContent key={paymentKey} className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Add Payment</DialogTitle>
          </DialogHeader>
          {paymentTarget && (
            <div className="space-y-3 py-1">
              <div className="rounded-md bg-[#f9fafb] border border-[#e5e7eb] px-3 py-2 text-xs text-[#6b7280]">
                {paymentTarget.booking_number} · {paymentTarget.representative_name}
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Payment Method *</label>
                <div className="flex flex-wrap gap-2">
                  {paymentTxCodes.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setPaymentForm((p) => ({ ...p, transaction_code_id: c.id }))}
                      className={`rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
                        paymentForm.transaction_code_id === c.id
                          ? "border-[#74a2b4] bg-[#74a2b4] text-white"
                          : "border-[#e5e7eb] bg-white text-[#374151] hover:bg-[#f3f4f6]"
                      }`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Amount *</label>
                <Input
                  type="number" step="0.01" min="0.01"
                  value={paymentForm.amount}
                  onChange={(e) => setPaymentForm((p) => ({ ...p, amount: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Reference No. *</label>
                <Input
                  value={paymentForm.reference_number}
                  onChange={(e) => setPaymentForm((p) => ({ ...p, reference_number: e.target.value }))}
                  placeholder="Check #, bank transfer ID, etc."
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Payment Date *</label>
                <DatePicker
                  value={paymentForm.payment_date}
                  onChange={(v) => setPaymentForm((p) => ({ ...p, payment_date: v }))}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Description</label>
                <Input
                  value={paymentForm.description}
                  onChange={(e) => setPaymentForm((p) => ({ ...p, description: e.target.value }))}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <button onClick={() => setPaymentTarget(null)} className="rounded-md border border-[#e5e7eb] px-4 py-2 text-sm hover:bg-[#f3f4f6]">Cancel</button>
            <button onClick={handleQuickPayment} disabled={paymentSaving} className="rounded-md bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white hover:bg-[#628d9e] disabled:opacity-50">
              {paymentSaving ? "Saving..." : "Add Payment"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// Sub-component for itinerary summary
function ItinerarySummary({ bookings, groupStartDate, groupEndDate }: {
  bookings: BookingSummary[];
  groupStartDate: string;
  groupEndDate: string;
}) {
  const supabase = createClient();
  const [allItems, setAllItems] = useState<any[]>([]);

  const groupBookings = bookings.filter((b) => !b.is_custom);
  const privateBookings = bookings.filter((b) => b.is_custom);
  const allIds = bookings.map((b) => b.id);

  useEffect(() => {
    if (allIds.length === 0) return;
    (async () => {
      const { data } = await supabase
        .from("order_items")
        .select("*, service_items(code, name, color, category, unit_type), bookings(id, booking_number, representative_name, is_custom)")
        .in("booking_id", allIds)
        .order("service_date")
        .order("service_item_id");
      setAllItems(data || []);
    })();
  }, [allIds.join(",")]);

  function isRoomItem(item: any) {
    const cat = (item.service_items?.category || "").toLowerCase();
    const unitType = (item.service_items?.unit_type || "").toLowerCase();
    return unitType === "room" || unitType === "night" || cat.includes("room") || cat.includes("accommodation");
  }

  function dayNumber(date: string) {
    const diff = (new Date(date).getTime() - new Date(groupStartDate).getTime()) / 86400000;
    return Math.round(diff) + 1;
  }

  function buildByDate(items: any[]) {
    const byDate: Record<string, Record<string, { name: string; color: string; category: string; isRoom: boolean; total_qty: number; bookings: { rep: string; qty: number; notes: string | null }[] }>> = {};
    for (const item of items) {
      const date = item.service_date;
      const code = item.service_items?.code || "?";
      if (!byDate[date]) byDate[date] = {};
      if (!byDate[date][code]) {
        byDate[date][code] = {
          name: item.service_items?.name || code,
          color: item.service_items?.color || "#9ca3af",
          category: item.service_items?.category || "",
          isRoom: isRoomItem(item),
          total_qty: 0,
          bookings: [],
        };
      }
      byDate[date][code].total_qty += Number(item.quantity);
      byDate[date][code].bookings.push({ rep: item.bookings?.representative_name || "", qty: Number(item.quantity), notes: item.notes });
    }
    return byDate;
  }

  function renderDays(byDate: ReturnType<typeof buildByDate>) {
    const sortedDates = Object.keys(byDate).sort();
    if (sortedDates.length === 0) return null;
    return (
      <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[140px]">Date</TableHead>
              <TableHead>Service</TableHead>
              <TableHead className="w-[80px] text-right">Qty</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedDates.map((date) => {
              const entries = Object.entries(byDate[date]);
              const day = dayNumber(date);
              return entries.map(([code, s], idx) => (
                <TableRow key={`${date}-${code}`}>
                  {idx === 0 && (
                    <TableCell rowSpan={entries.length} className="border-r border-[#f3f4f6] align-top">
                      <span className="block text-xs font-semibold text-[#374151]">Day {day}</span>
                      <span className="block text-xs text-[#9ca3af]">{date}</span>
                    </TableCell>
                  )}
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                      {s.category && <span className="text-[10px] font-medium uppercase tracking-wide text-[#9ca3af]">{s.category} ·</span>}
                      <span className="text-sm font-medium text-[#111827]">{s.name}</span>
                    </div>
                    {s.isRoom && (
                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 pl-4">
                        {s.bookings.map((b, i) => (
                          <span key={i} className="text-xs text-[#9ca3af]">{b.rep} × {b.qty}{b.notes ? ` (${b.notes})` : ""}</span>
                        ))}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-sm font-medium text-[#374151]">× {s.total_qty}</TableCell>
                </TableRow>
              ));
            })}
          </TableBody>
        </Table>
      </div>
    );
  }

  const groupItems = allItems.filter((i) => groupBookings.some((b) => b.id === i.booking_id));
  const groupByDate = buildByDate(groupItems);
  const hasGroup = groupBookings.length > 0 && Object.keys(groupByDate).length > 0;

  if (allItems.length === 0) {
    return <div className="rounded-xl border border-[#e5e7eb] bg-white p-8 text-center text-muted-foreground shadow-sm">No itinerary items</div>;
  }

  return (
    <div className="space-y-4">
      {/* Group Tour section */}
      {hasGroup && (
        <div>
          <div className="mb-2 flex items-center gap-2">
            <span className="text-sm font-semibold text-[#374151]">Group Tour</span>
            <span className="rounded-full bg-[#e5e7eb] px-2 py-0.5 text-xs text-[#6b7280]">{groupBookings.length} booking{groupBookings.length > 1 ? "s" : ""}</span>
          </div>
          {renderDays(groupByDate)}

        </div>
      )}

      {/* Private bookings */}
      {privateBookings.map((pb) => {
        const pbItems = allItems.filter((i) => i.booking_id === pb.id);
        const pbByDate = buildByDate(pbItems);
        if (Object.keys(pbByDate).length === 0) return null;
        return (
          <div key={pb.id}>
            <div className="mb-2 flex items-center gap-2">
              <span className="text-sm font-semibold text-[#374151]">{pb.booking_number}</span>
              <span className="text-sm text-[#6b7280]">{pb.representative_name}</span>
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">♥ Private</span>
            </div>
            {renderDays(pbByDate)}
          </div>
        );
      })}
    </div>
  );
}
