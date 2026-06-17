"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/input";
import { DatePicker } from "@/components/ui/date-picker";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { toast } from "sonner";
import { ClipboardList } from "lucide-react";
import { naturalSortByCode } from "@/lib/natural-sort";
import type { BookingData } from "@/app/(app)/bookings/[id]/page";
import { useUnsavedWarning } from "@/hooks/use-unsaved-warning";
import { checkGuideConflicts, formatConflicts } from "@/lib/guide-conflicts";

interface Props {
  booking: BookingData | null;
  isNew: boolean;
  onSaved: (booking: BookingData) => void;
}

interface TourType {
  id: string;
  code: string;
  name: string;
  description: string | null;
}
interface Group {
  id: string;
  group_number: string;
  start_date: string;
  end_date: string;
  group_guides: { guide_id: string; role: string }[];
}
interface Guide {
  id: string;
  name: string;
  role: string;
  calendar_color: string;
}

// special_notes 欄位用兩種分隔符切三段，避免改 DB schema
// [行程內容] ITIN_DELIMITER [Room Note] NOTE_DELIMITER [Special Note]
const ITIN_DELIMITER = "\n---ITINERARY-NOTE-END---\n";
const NOTE_DELIMITER = "\n---ROOM-NOTE-END---\n";

function splitNotes(combined: string | null | undefined): { itinerary: string; room: string; special: string } {
  if (!combined) return { itinerary: "", room: "", special: "" };

  // 先切 itinerary
  let itinerary = "";
  let rest = combined;
  const itinIdx = rest.indexOf(ITIN_DELIMITER);
  if (itinIdx !== -1) {
    itinerary = rest.slice(0, itinIdx);
    rest = rest.slice(itinIdx + ITIN_DELIMITER.length);
  }

  // 再切 room/special
  const roomIdx = rest.indexOf(NOTE_DELIMITER);
  if (roomIdx === -1) {
    // 沒有 ROOM 分隔符 → 整段視為 Special（舊資料相容）
    return { itinerary, room: "", special: rest };
  }
  return {
    itinerary,
    room: rest.slice(0, roomIdx),
    special: rest.slice(roomIdx + NOTE_DELIMITER.length),
  };
}

function combineNotes(itinerary: string, room: string, special: string): string {
  let result = "";
  if (itinerary) result = itinerary + ITIN_DELIMITER;
  if (room && special) result += room + NOTE_DELIMITER + special;
  else if (room) result += room + NOTE_DELIMITER;
  else if (special) result += special;
  return result;
}

export function BookingHeader({ booking, isNew, onSaved }: Props) {
  const supabase = createClient();
  const [saving, setSaving] = useState(false);
  // setSaving 是 async, 真的要擋雙擊要用 ref 同步檢查
  const savingRef = useRef(false);
  const [tourTypes, setTourTypes] = useState<TourType[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [guides, setGuides] = useState<Guide[]>([]);

  const [optionsLoaded, setOptionsLoaded] = useState(false);

  const initialNotes = splitNotes(booking?.special_notes);
  const [form, setForm] = useState({
    start_date: booking?.start_date || "",
    end_date: booking?.end_date || "",
    representative_name: booking?.representative_name || "",
    representative_contact: booking?.representative_contact || "",
    itinerary_note: initialNotes.itinerary,
    room_note: initialNotes.room,
    special_note: initialNotes.special,
    group_id: booking?.group_id || "",
    tour_type_id: booking?.tour_type_id || "",
    pax: (booking as any)?.pax != null ? String((booking as any).pax) : "",
    is_custom: (booking as any)?.is_custom || false,
    custom_type: (booking as any)?.custom_type || "private",
  });

  const [selectedGuides, setSelectedGuides] = useState<string[]>(
    booking?.booking_guides?.filter((g) => g.role === "guide").map((g) => g.guide_id) || []
  );
  const [selectedHelpers, setSelectedHelpers] = useState<string[]>(
    booking?.booking_guides?.filter((g) => g.role === "helper").map((g) => g.guide_id) || []
  );

  useEffect(() => {
    Promise.all([
      supabase.from("tour_types").select("id, code, name, description").eq("active", true).order("code"),
      supabase.from("groups").select("id, group_number, start_date, end_date, group_guides(guide_id, role)").order("group_number"),
      supabase.from("guides").select("id, name, role, calendar_color").eq("active", true).order("name"),
    ]).then(([ttRes, grpRes, guideRes]) => {
      setTourTypes(naturalSortByCode(ttRes.data || []));
      setGroups(grpRes.data || []);
      setGuides(guideRes.data || []);
      setOptionsLoaded(true);
    });
  }, []);

  // (舊的「自動把 tour_types.description 塞進 special_notes」邏輯已移除
  //   現在改在右側「行程內容」區塊獨立顯示，避免污染使用者的 Notes 欄位)

  function setField(key: string, value: string) {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === "group_id") {
        // value is "" (private), "__day_tour__", or an actual group id
        if (value === "__day_tour__") {
          next.is_custom = true;
          next.custom_type = "day_tour";
          next.group_id = "";
        } else if (!value || value === "__none__") {
          next.is_custom = true;
          next.custom_type = "private";
          next.group_id = "";
        } else {
          next.is_custom = false;
          next.custom_type = "private";
          next.group_id = value;
          const grp = groups.find((g) => g.id === value);
          if (grp) {
            next.start_date = grp.start_date;
            next.end_date = grp.end_date;
            setSelectedGuides(grp.group_guides.filter((g) => g.role === "guide").map((g) => g.guide_id));
            setSelectedHelpers(grp.group_guides.filter((g) => g.role === "helper").map((g) => g.guide_id));
          }
        }
      }
      return next;
    });
  }

  // 訂單已取消就不應該再被編輯, 整個表單變唯讀, Save 按鈕也藏起來
  const isCancelled = booking?.status === "cancelled";

  // 比對當前表單跟初始值, 有改就 dirty (用 JSON.stringify 偷懶但夠用)
  const initialSnapshot = useMemo(
    () =>
      JSON.stringify({
        form: {
          start_date: booking?.start_date || "",
          end_date: booking?.end_date || "",
          representative_name: booking?.representative_name || "",
          representative_contact: booking?.representative_contact || "",
          itinerary_note: splitNotes(booking?.special_notes).itinerary,
          room_note: splitNotes(booking?.special_notes).room,
          special_note: splitNotes(booking?.special_notes).special,
          group_id: booking?.group_id || "",
          tour_type_id: booking?.tour_type_id || "",
          pax: (booking as any)?.pax != null ? String((booking as any).pax) : "",
          is_custom: (booking as any)?.is_custom || false,
          custom_type: (booking as any)?.custom_type || "private",
        },
        guides: booking?.booking_guides?.filter((g) => g.role === "guide").map((g) => g.guide_id).sort() || [],
        helpers: booking?.booking_guides?.filter((g) => g.role === "helper").map((g) => g.guide_id).sort() || [],
      }),
    [booking]
  );
  const currentSnapshot = JSON.stringify({
    form,
    guides: [...selectedGuides].sort(),
    helpers: [...selectedHelpers].sort(),
  });
  const dirty = !saving && initialSnapshot !== currentSnapshot;
  useUnsavedWarning(dirty);

  async function handleSave() {
    if (savingRef.current) return; // 同步擋雙擊
    if (
      !form.start_date ||
      !form.end_date ||
      !form.representative_name ||
      !form.representative_contact ||
      !form.tour_type_id
    ) {
      toast.error("Please fill in all required fields");
      return;
    }
    if (!form.pax || parseInt(form.pax) < 1) {
      toast.error("Please enter pax");
      return;
    }
    if (form.end_date < form.start_date) {
      toast.error("結束日期不能早於起始日期");
      return;
    }

    // 導遊衝突檢查 (排除自己 + 自己所屬團, 不然會跟自己撞)
    const allGuideIds = [...selectedGuides, ...selectedHelpers];
    if (allGuideIds.length > 0) {
      const conflicts = await checkGuideConflicts(
        supabase,
        allGuideIds,
        form.start_date,
        form.end_date,
        booking?.id,
        form.group_id || undefined
      );
      if (conflicts.length > 0) {
        const ok = window.confirm(
          `以下導遊在這段時間有衝突, 還是要存嗎?\n\n${formatConflicts(conflicts)}`
        );
        if (!ok) return;
      }
    }

    // 重複預訂偵測: 同 contact 在重疊日期有別的有效訂單?
    if (form.representative_contact) {
      let q = supabase
        .from("bookings")
        .select("booking_number, start_date, end_date, status")
        .eq("representative_contact", form.representative_contact)
        .neq("status", "cancelled")
        .lte("start_date", form.end_date)
        .gte("end_date", form.start_date);
      if (booking?.id) q = q.neq("id", booking.id);
      const { data: dups } = await q;
      if (dups && dups.length > 0) {
        const list = dups
          .map((b: any) => `  • ${b.booking_number} (${b.start_date} ~ ${b.end_date})`)
          .join("\n");
        const ok = window.confirm(
          `這個聯絡方式 (${form.representative_contact}) 在這段時間已有訂單:\n\n${list}\n\n還是要存嗎?`
        );
        if (!ok) return;
      }
    }

    savingRef.current = true;
    setSaving(true);

    // created_by/updated_by 改由 DB trigger 用 auth.uid() 自動填 (audit-fields migration)
    const payload = {
      start_date: form.start_date,
      end_date: form.end_date,
      representative_name: form.representative_name,
      representative_contact: form.representative_contact || null,
      special_notes: combineNotes(form.itinerary_note, form.room_note, form.special_note) || null,
      group_id: form.group_id || null,
      tour_type_id: form.tour_type_id,
      is_custom: form.is_custom,
      custom_type: form.custom_type,
    };

    let bookingId = booking?.id;

    if (isNew) {
      // Generate booking number: BK-yyMMdd-XXX or BK-yyMMdd-TOURCODE if custom
      const [yy, mm, dd] = form.start_date.split("-");
      const prefix = `BK-${yy.slice(2)}${mm}${dd}`;
      let booking_number: string;
      if (form.is_custom) {
        const tourCode = tourTypes.find((t) => t.id === form.tour_type_id)?.code || "CUSTOM";
        booking_number = `${prefix}-${tourCode}`;
      } else {
        const { count } = await supabase
          .from("bookings")
          .select("id", { count: "exact", head: true })
          .like("booking_number", `${prefix}%`);
        const seq = String((count || 0) + 1).padStart(3, "0");
        booking_number = `${prefix}-${seq}`;
      }

      const { data, error } = await supabase
        .from("bookings")
        .insert({ ...payload, booking_number })
        .select("id")
        .single();
      if (error) {
        toast.error(error.message);
        savingRef.current = false;
        setSaving(false);
        return;
      }
      bookingId = data.id;

      // 廣播「新訂單」通知給所有後台使用者 (走 server-side API, 因為要列 auth.users)
      try {
        const { data: { user } } = await supabase.auth.getUser();
        const displayName =
          user?.user_metadata?.display_name ||
          user?.user_metadata?.username ||
          user?.email?.split("@")[0] ||
          "Staff";
        await fetch("/api/notifications/broadcast", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "booking_created",
            title: "新訂單",
            message: `${displayName} 新增了訂單 ${booking_number}`,
            booking_id: bookingId,
            metadata: { created_by: user?.id ?? null, created_by_name: displayName },
          }),
        });
      } catch (err) {
        // 通知寫入失敗不影響訂單儲存, 但要 log 出來方便事後 debug
        console.error("[booking] broadcast notification failed", err);
      }
    } else {
      const { error } = await supabase
        .from("bookings")
        .update(payload)
        .eq("id", bookingId);
      if (error) {
        toast.error(error.message);
        savingRef.current = false;
        setSaving(false);
        return;
      }
      // Update booking_number separately if is_custom
      if (form.is_custom) {
        const [yy, mm, dd] = form.start_date.split("-");
        const tourCode = tourTypes.find((t) => t.id === form.tour_type_id)?.code || "CUSTOM";
        const newBookingNumber = `BK-${yy.slice(2)}${mm}${dd}-${tourCode}`;
        await supabase.from("bookings").update({ booking_number: newBookingNumber } as any).eq("id", bookingId);
      }
    }

    // 報價人數 (pax) — 容錯寫入: 若 migration 尚未跑 (欄位不存在), 失敗也不影響 booking 已存
    if (bookingId) {
      const paxVal = form.pax ? parseInt(form.pax) : null;
      const { error: paxErr } = await supabase.from("bookings").update({ pax: paxVal } as any).eq("id", bookingId);
      if (paxErr) console.warn("[booking] pax 寫入失敗 (可能 migration 未跑):", paxErr.message);
    }

    // Sync guide assignments
    await supabase.from("booking_guides").delete().eq("booking_id", bookingId!);
    const guideRows = [
      ...selectedGuides.map((gid) => ({ booking_id: bookingId!, guide_id: gid, role: "guide" })),
      ...selectedHelpers.map((gid) => ({ booking_id: bookingId!, guide_id: gid, role: "helper" })),
    ];
    if (guideRows.length > 0) {
      await supabase.from("booking_guides").insert(guideRows);
    }

    // Re-fetch full booking
    const { data: full } = await supabase
      .from("bookings")
      .select(
        "*, tour_types(id, code, name), groups(id, group_number, start_date, end_date), booking_guides(id, guide_id, role, guides(id, name, calendar_color))"
      )
      .eq("id", bookingId!)
      .single();

    toast.success(isNew ? "Booking created" : "Booking updated");
    onSaved(full as unknown as BookingData);
    savingRef.current = false;
    setSaving(false);
  }

  const guideOptions = guides.filter((g) => g.role === "guide");
  const helperOptions = guides.filter((g) => g.role === "helper");

  return (
    <div className="rounded-xl border border-[#e5e7eb] bg-white p-4 md:p-5 shadow-sm shadow-black/[0.03]">
      {isCancelled && (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
          此訂單已取消, 編輯已鎖定。如需修改請先 revert to open。
        </div>
      )}
      <div className={`grid grid-cols-1 gap-6 lg:grid-cols-[3fr_2fr] ${isCancelled ? "pointer-events-none opacity-60" : ""}`}>
        {/* === LEFT: 4 rows of form fields === */}
        <div className="space-y-4">
          {/* Row 1: Start Date | End Date */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-[#6b7280]">Start Date *</Label>
              <DatePicker value={form.start_date} onChange={(v) => setField("start_date", v)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-[#6b7280]">End Date *</Label>
              <DatePicker value={form.end_date} onChange={(v) => setField("end_date", v)} defaultMonth={form.start_date} />
            </div>
          </div>

          {/* Row 2: Tour Type | Group */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5 min-w-0">
              <Label className="text-xs font-medium text-[#6b7280]">Tour Type *</Label>
              <Select
                value={form.tour_type_id}
                onValueChange={(v) => setField("tour_type_id", v ?? "")}
              >
                <SelectTrigger className="w-full">
                  <span data-slot="select-value" className="block flex-1 min-w-0 truncate text-left text-sm">
                    {form.tour_type_id && optionsLoaded
                      ? (() => { const t = tourTypes.find((x) => x.id === form.tour_type_id); return t ? `${t.code} - ${t.name}` : null; })()
                      : <span className="text-muted-foreground">{optionsLoaded ? "Select..." : "Loading..."}</span>}
                  </span>
                </SelectTrigger>
                <SelectContent>
                  {tourTypes.map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.code} - {t.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 min-w-0">
              <Label className="text-xs font-medium text-[#6b7280]">Group (Merged)</Label>
              <Select
                value={form.group_id || (form.custom_type === "day_tour" ? "__day_tour__" : "__none__")}
                onValueChange={(v) => setField("group_id", v ?? "")}
              >
                <SelectTrigger className="w-full">
                  <span data-slot="select-value" className="block flex-1 min-w-0 truncate text-left text-sm">
                    {optionsLoaded
                      ? form.group_id
                        ? (groups.find((g) => g.id === form.group_id)?.group_number ?? <span className="text-muted-foreground">Select...</span>)
                        : form.custom_type === "day_tour"
                          ? "☀ Day Tour"
                          : "♥ Private Group"
                      : <span className="text-muted-foreground">Loading...</span>}
                  </span>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">♥ Private Group</SelectItem>
                  <SelectItem value="__day_tour__">☀ Day Tour</SelectItem>
                  {groups.map((g) => (
                    <SelectItem key={g.id} value={g.id}>{g.group_number}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {form.is_custom && form.start_date && form.tour_type_id && (() => {
                const [yy, mm, dd] = form.start_date.split("-");
                const code = tourTypes.find((t) => t.id === form.tour_type_id)?.code || "TOURCODE";
                const icon = form.custom_type === "day_tour" ? "☀" : "♥";
                return (
                  <p className="mt-1 text-[11px] font-mono font-medium text-[#74a2b4]">
                    {icon} BK-{yy.slice(2)}{mm}{dd}-{code}
                  </p>
                );
              })()}
            </div>
          </div>

          {/* Row 3: Rep Name | Contact | 人數 (人數必填; 團費依此自動帶到 folio) */}
          <div className="grid grid-cols-[1fr_1fr_auto] gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-[#6b7280]">Representative Name *</Label>
              <Input value={form.representative_name} onChange={(e) => setField("representative_name", e.target.value)} placeholder="English name" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-[#6b7280]">Contact Info *</Label>
              <Input value={form.representative_contact} onChange={(e) => setField("representative_contact", e.target.value)} placeholder="Line ID" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-[#6b7280]">Pax *</Label>
              <Input
                type="number"
                min={1}
                value={form.pax}
                onChange={(e) => setField("pax", e.target.value)}
                placeholder="4"
                className="w-20"
              />
            </div>
          </div>

          {/* Row 4: Guides | Helpers */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-[#6b7280]">Guides</Label>
              <div className="flex flex-wrap gap-1.5">
                {guideOptions.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() =>
                      setSelectedGuides((prev) =>
                        prev.includes(g.id) ? prev.filter((x) => x !== g.id) : [...prev, g.id]
                      )
                    }
                    className={`inline-flex h-8 items-center rounded-full border px-4 text-sm font-medium transition-colors ${
                      selectedGuides.includes(g.id)
                        ? "border-transparent text-white"
                        : "border-[#e5e7eb] text-[#6b7280] hover:border-[#74a2b4]/50"
                    }`}
                    style={
                      selectedGuides.includes(g.id)
                        ? { backgroundColor: g.calendar_color }
                        : undefined
                    }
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
                    onClick={() =>
                      setSelectedHelpers((prev) =>
                        prev.includes(g.id) ? prev.filter((x) => x !== g.id) : [...prev, g.id]
                      )
                    }
                    className={`inline-flex h-8 items-center rounded-full border px-4 text-sm font-medium transition-colors ${
                      selectedHelpers.includes(g.id)
                        ? "border-transparent text-white"
                        : "border-[#e5e7eb] text-[#6b7280] hover:border-[#74a2b4]/50"
                    }`}
                    style={
                      selectedHelpers.includes(g.id)
                        ? { backgroundColor: g.calendar_color }
                        : undefined
                    }
                  >
                    {g.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* === RIGHT: Notes column === */}
        <div className="space-y-3">
          {/* 行程內容：icon + 單行 input，預設帶入 tour_types.description 為 placeholder
              客人填了就覆寫，存進 special_notes 的 itinerary 區段 */}
          <div className="relative">
            <ClipboardList className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9ca3af]" />
            <Input
              className="pl-8"
              value={form.itinerary_note}
              onChange={(e) => setField("itinerary_note", e.target.value)}
              placeholder={
                tourTypes.find((t) => t.id === form.tour_type_id)?.description?.trim()
                || "請到主檔 Tour Types 填寫此團型的行程內容"
              }
            />
          </div>

          {/* Room Note */}
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-[#6b7280]">Room Note</Label>
            <Textarea
              value={form.room_note}
              onChange={(e) => setField("room_note", e.target.value)}
              rows={3}
            />
          </div>

          {/* Special Note */}
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-[#6b7280]">Special Note</Label>
            <Textarea
              value={form.special_note}
              onChange={(e) => setField("special_note", e.target.value)}
              rows={3}
              placeholder="客人特殊需求、過敏、行程備註等"
            />
          </div>
        </div>
      </div>
      {!isCancelled && (
        <div className="mt-4 flex justify-end">
          <button
            onClick={handleSave}
            disabled={saving}
            className="rounded-lg bg-[#74a2b4] px-5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#628d9e] disabled:opacity-50"
          >
            {saving ? "Saving..." : isNew ? "Create Booking" : "Save Changes"}
          </button>
        </div>
      )}
    </div>
  );
}
