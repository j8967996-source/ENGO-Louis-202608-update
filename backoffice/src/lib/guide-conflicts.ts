import type { SupabaseClient } from "@supabase/supabase-js";

export interface GuideConflict {
  guideId: string;
  guideName: string;
  conflicts: {
    type: "booking" | "group" | "dayoff";
    label: string;
    start: string;
    end: string;
  }[];
}

// 檢查一組導遊在指定日期區間有沒有衝突 (其他團 / 其他訂單 / 請假)
// excludeBookingId: 編輯既有 booking 時排除自己
// excludeGroupId  : 編輯既有 group 或 booking 屬於某團時排除該團 + 團底下的 booking
export async function checkGuideConflicts(
  supabase: SupabaseClient<any, any, any, any, any>,
  guideIds: string[],
  startDate: string,
  endDate: string,
  excludeBookingId?: string,
  excludeGroupId?: string
): Promise<GuideConflict[]> {
  if (guideIds.length === 0 || !startDate || !endDate) return [];

  // 如果有 excludeGroupId, 先撈出團底下的 booking 一起排除
  let extraExcludeBookings: string[] = [];
  if (excludeGroupId) {
    const { data } = await supabase
      .from("bookings")
      .select("id")
      .eq("group_id", excludeGroupId);
    extraExcludeBookings = (data || []).map((b: any) => b.id);
  }
  const excludedBookingIds = new Set<string>(extraExcludeBookings);
  if (excludeBookingId) excludedBookingIds.add(excludeBookingId);

  const [bookingRes, groupRes, dayoffRes, guideRes] = await Promise.all([
    supabase
      .from("booking_guides")
      .select("guide_id, bookings(id, booking_number, start_date, end_date, status, group_id)")
      .in("guide_id", guideIds),
    supabase
      .from("group_guides")
      .select("guide_id, groups(id, group_number, start_date, end_date)")
      .in("guide_id", guideIds),
    supabase
      .from("guide_dayoffs")
      .select("guide_id, start_date, end_date")
      .in("guide_id", guideIds),
    supabase.from("guides").select("id, name").in("id", guideIds),
  ]);

  const guideMap = new Map<string, string>(
    ((guideRes.data as any[]) || []).map((g) => [g.id, g.name])
  );
  const result = new Map<string, GuideConflict>();
  function add(guideId: string, c: GuideConflict["conflicts"][number]) {
    if (!result.has(guideId)) {
      result.set(guideId, {
        guideId,
        guideName: guideMap.get(guideId) || guideId,
        conflicts: [],
      });
    }
    result.get(guideId)!.conflicts.push(c);
  }

  for (const row of (bookingRes.data as any[]) || []) {
    const b = row.bookings;
    if (!b) continue;
    if (b.status === "cancelled") continue;
    if (excludedBookingIds.has(b.id)) continue;
    // 屬於同個 (要排除的) 團的 booking 也跳過
    if (excludeGroupId && b.group_id === excludeGroupId) continue;
    if (b.start_date <= endDate && b.end_date >= startDate) {
      add(row.guide_id, {
        type: "booking",
        label: `${b.booking_number} (${b.start_date} ~ ${b.end_date})`,
        start: b.start_date,
        end: b.end_date,
      });
    }
  }

  for (const row of (groupRes.data as any[]) || []) {
    const g = row.groups;
    if (!g) continue;
    if (excludeGroupId && g.id === excludeGroupId) continue;
    if (g.start_date <= endDate && g.end_date >= startDate) {
      add(row.guide_id, {
        type: "group",
        label: `${g.group_number} (${g.start_date} ~ ${g.end_date})`,
        start: g.start_date,
        end: g.end_date,
      });
    }
  }

  for (const row of (dayoffRes.data as any[]) || []) {
    if (row.start_date <= endDate && row.end_date >= startDate) {
      add(row.guide_id, {
        type: "dayoff",
        label: `請假 (${row.start_date} ~ ${row.end_date})`,
        start: row.start_date,
        end: row.end_date,
      });
    }
  }

  return Array.from(result.values()).filter((g) => g.conflicts.length > 0);
}

// 把衝突結果轉成可讀字串 (給 confirm dialog 顯示用)
export function formatConflicts(conflicts: GuideConflict[]): string {
  return conflicts
    .map((g) => {
      const lines = g.conflicts.map((c) => {
        const tag = c.type === "dayoff" ? "🛌" : c.type === "group" ? "★" : "•";
        return `  ${tag} ${c.label}`;
      });
      return `${g.guideName}:\n${lines.join("\n")}`;
    })
    .join("\n\n");
}
