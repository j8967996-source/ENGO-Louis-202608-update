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

export function BookingHeader({ booking, isNew, onSaved }: Props) {
  const supabase = createClient();
  const [saving, setSaving] = useState(false);
  // setSaving 是 async, 真的要擋雙擊要用 ref 同步檢查
  const savingRef = useRef(false);
  const [tourTypes, setTourTypes] = useState<TourType[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [guides, setGuides] = useState<Guide[]>([]);

  const [optionsLoaded, setOptionsLoaded] = useState(false);

  const [form, setForm] = useState({
    start_date: booking?.start_date || "",
    end_date: booking?.end_date || "",
    representative_name: booking?.representative_name || "",
    representative_contact: booking?.representative_contact || "",
    erp_number: (booking as any)?.erp_number || "",
    special_notes: booking?.special_notes || "",
    group_id: booking?.group_id || "",
    tour_type_id: booking?.tour_type_id || "",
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
      setTourTypes(ttRes.data || []);
      setGroups(grpRes.data || []);
      setGuides(guideRes.data || []);
      setOptionsLoaded(true);
    });
  }, []);

  // Auto-fill special_notes from tour type description once options are loaded
  useEffect(() => {
    if (!optionsLoaded) return;
    const tourTypeId = booking?.tour_type_id || form.tour_type_id;
    if (!tourTypeId) return;
    const tt = tourTypes.find((t) => t.id === tourTypeId);
    if (tt?.description) {
      const desc = tt.description;
      setForm((prev) => {
        if (prev.special_notes?.includes(desc)) return prev;
        const combined = prev.special_notes ? `${prev.special_notes}\n${desc}` : desc;
        return { ...prev, special_notes: combined };
      });
    }
  }, [optionsLoaded]);

  function setField(key: string, value: string) {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === "tour_type_id") {
        const tt = tourTypes.find((t) => t.id === value);
        if (tt?.description) {
          const desc = tt.description;
          if (!prev.special_notes?.includes(desc)) {
            next.special_notes = prev.special_notes ? `${prev.special_notes}\n${desc}` : desc;
          }
        }
      }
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
          erp_number: (booking as any)?.erp_number || "",
          special_notes: booking?.special_notes || "",
          group_id: booking?.group_id || "",
          tour_type_id: booking?.tour_type_id || "",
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
    if (!form.start_date || !form.end_date || !form.representative_name || !form.tour_type_id) {
      toast.error("Please fill in all required fields");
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

    // 抓當前使用者, 順手寫進 updated_by 跟 updated_by_name (audit 用)
    const { data: { user: currentUser } } = await supabase.auth.getUser();
    const currentUserName =
      currentUser?.user_metadata?.username ||
      currentUser?.email?.split("@")[0] ||
      "Unknown";

    const payload = {
      start_date: form.start_date,
      end_date: form.end_date,
      representative_name: form.representative_name,
      representative_contact: form.representative_contact || null,
      erp_number: form.erp_number || null,
      special_notes: form.special_notes || null,
      group_id: form.group_id || null,
      tour_type_id: form.tour_type_id,
      is_custom: form.is_custom,
      updated_by: currentUser?.id ?? null,
      updated_by_name: currentUserName,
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
          user?.user_metadata?.username || user?.email?.split("@")[0] || "Staff";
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
      } catch {
        // 通知寫入失敗不影響訂單儲存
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
      <div className={`space-y-4 ${isCancelled ? "pointer-events-none opacity-60" : ""}`}>
        {/* Row 1: Dates + Tour Type + Rep + Contact */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-[176px_176px_210px_1fr_1fr]">
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-[#6b7280]">Start Date *</Label>
            <DatePicker value={form.start_date} onChange={(v) => setField("start_date", v)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-[#6b7280]">End Date *</Label>
            <DatePicker value={form.end_date} onChange={(v) => setField("end_date", v)} />
          </div>
          <div className="space-y-1.5 col-span-2 md:col-span-1">
            <Label className="text-xs font-medium text-[#6b7280]">Tour Type *</Label>
            <Select
              value={optionsLoaded ? form.tour_type_id : undefined}
              onValueChange={(v) => setField("tour_type_id", v ?? "")}
            >
              <SelectTrigger>
                <span data-slot="select-value" className="flex flex-1 text-left text-sm">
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
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-[#6b7280]">Representative Name *</Label>
            <Input value={form.representative_name} onChange={(e) => setField("representative_name", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-[#6b7280]">Contact Info</Label>
            <Input value={form.representative_contact} onChange={(e) => setField("representative_contact", e.target.value)} />
          </div>
        </div>

        {/* Row 2: Group | ERP# | Guides | Helpers */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-[200px_140px_1fr_1fr]">
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-[#6b7280]">Group (Merged)</Label>
            <Select
              value={optionsLoaded
                ? (form.group_id || (form.custom_type === "day_tour" ? "__day_tour__" : "__none__"))
                : undefined}
              onValueChange={(v) => setField("group_id", v ?? "")}
            >
              <SelectTrigger>
                <span data-slot="select-value" className="flex flex-1 text-left text-sm">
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
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-[#6b7280]">ERP #</Label>
            <Input value={form.erp_number} onChange={(e) => setField("erp_number", e.target.value)} />
          </div>
          <div className="space-y-1.5 col-span-2 md:col-span-1">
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
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    selectedGuides.includes(g.id)
                      ? "border-[#74a2b4] bg-[#74a2b4]/10 text-[#74a2b4]"
                      : "border-[#e5e7eb] text-[#6b7280] hover:border-[#74a2b4]/50"
                  }`}
                >
                  <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: g.calendar_color }} />
                  {g.name}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5 col-span-2 md:col-span-1">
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
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    selectedHelpers.includes(g.id)
                      ? "border-[#74a2b4] bg-[#74a2b4]/10 text-[#74a2b4]"
                      : "border-[#e5e7eb] text-[#6b7280] hover:border-[#74a2b4]/50"
                  }`}
                >
                  {g.name}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Row 3: Notes */}
        <div className="space-y-1.5">
          <Label className="text-xs font-medium text-[#6b7280]">Special Notes</Label>
          <Textarea value={form.special_notes} onChange={(e) => setField("special_notes", e.target.value)} rows={2} />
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
