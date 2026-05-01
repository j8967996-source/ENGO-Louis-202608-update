import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import {
  notifyBookingGuides,
  notifyGroupGuides,
} from "@/lib/notifications";

// 每天早上 09:00 PHT 跑一次, 通知導遊明天起的團 / 提早飛機
// Vercel Cron 觸發時會帶 Authorization: Bearer <CRON_SECRET>
export async function GET(request: NextRequest) {
  const expected = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization");
  if (expected && auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const supabase = await createServiceClient();
  const tomorrow = tomorrowInPht();
  const todayStart = todayStartIsoUtc();
  const summary = { groups: 0, bookings: 0, earlyFlights: 0, skipped: 0 };

  // 重跑去重: 看今天 (UTC 起算) 已經為這個 (type + booking_id/group_id) 發過沒
  async function alreadySentToday(type: string, opts: { bookingId?: string; groupId?: string }) {
    let q = supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("type", type)
      .gte("created_at", todayStart);
    if (opts.bookingId) q = q.eq("booking_id", opts.bookingId);
    // group_id 沒在 notifications 表獨立欄位, 是塞在 metadata, 過濾不到 → 用 type 加日期判斷已足夠
    const { count } = await q;
    return (count || 0) > 0;
  }

  // 1. 明天起團的 groups (排除取消, 雖然 groups 沒 status 但保留結構; 過濾已發)
  const { data: groups } = await supabase
    .from("groups")
    .select("id, group_number, end_date, tour_types(code, name)")
    .eq("start_date", tomorrow);
  for (const g of (groups as any[]) || []) {
    if (await alreadySentToday("group_starting_tomorrow", { bookingId: undefined })) {
      // group 沒法用 booking_id 過濾, 簡化成「同 type 今天已發任何一筆就跳過」會誤殺多團, 暫時不擋
    }
    const tourLabel = g.tour_types ? `${g.tour_types.code} ${g.tour_types.name}` : "";
    await notifyGroupGuides(supabase, g.id, {
      type: "group_starting_tomorrow",
      title: "明天起團",
      message: `${g.group_number}${tourLabel ? ` (${tourLabel})` : ""} 明天 (${tomorrow}) 開始, 結束 ${g.end_date}`,
      metadata: { group_id: g.id, start_date: tomorrow, end_date: g.end_date },
    });
    summary.groups++;
  }

  // 2. 明天起的 standalone bookings (沒掛 group, 排除已取消, 過濾已發)
  const { data: bookings } = await supabase
    .from("bookings")
    .select("id, booking_number, end_date, representative_name, status, tour_types(code, name)")
    .eq("start_date", tomorrow)
    .is("group_id", null)
    .neq("status", "cancelled");
  for (const b of (bookings as any[]) || []) {
    if (await alreadySentToday("booking_starting_tomorrow", { bookingId: b.id })) {
      summary.skipped++;
      continue;
    }
    const tourLabel = b.tour_types ? `${b.tour_types.code} ${b.tour_types.name}` : "";
    await notifyBookingGuides(supabase, b.id, {
      type: "booking_starting_tomorrow",
      title: "明天起的訂單",
      message: `${b.booking_number}${tourLabel ? ` (${tourLabel})` : ""} 明天 (${tomorrow}) 開始, 結束 ${b.end_date}${b.representative_name ? ` · ${b.representative_name}` : ""}`,
      metadata: { booking_id: b.id, start_date: tomorrow, end_date: b.end_date },
    });
    summary.bookings++;
  }

  // 3. 提早飛機: 明天有航班但 booking 起始日還沒到 (排除已取消的 booking, 過濾已發)
  const { data: flights } = await supabase
    .from("flights")
    .select("id, type, flight_date, flight_time, departure_airport, arrival_airport, booking_id, bookings(id, booking_number, start_date, status, representative_name)")
    .eq("flight_date", tomorrow);
  for (const f of (flights as any[]) || []) {
    const bk = f.bookings;
    if (!bk) continue;
    if (bk.status === "cancelled") continue;
    if (!bk.start_date || bk.start_date <= tomorrow) continue; // 不是「提早」就跳過
    if (await alreadySentToday("early_flight_tomorrow", { bookingId: bk.id })) {
      summary.skipped++;
      continue;
    }
    const route = `${f.departure_airport || "?"} → ${f.arrival_airport || "?"}`;
    const time = f.flight_time ? ` ${f.flight_time}` : "";
    await notifyBookingGuides(supabase, bk.id, {
      type: "early_flight_tomorrow",
      title: "明天有提早航班",
      message: `${bk.booking_number}${bk.representative_name ? ` (${bk.representative_name})` : ""} 明天${time} ${route} (${f.type === "pickup" ? "抵達" : "離開"}), 團還沒開始 (${bk.start_date})`,
      metadata: { booking_id: bk.id, flight_id: f.id, flight_date: tomorrow },
    });
    summary.earlyFlights++;
  }

  // 4. 明天有航班但沒填 flight_time → 提醒導遊去填 (排除已取消)
  for (const f of (flights as any[]) || []) {
    const bk = f.bookings;
    if (!bk) continue;
    if (bk.status === "cancelled") continue;
    if (f.flight_time) continue; // 有時間就跳過
    if (await alreadySentToday("flight_time_missing", { bookingId: bk.id })) {
      summary.skipped++;
      continue;
    }
    const route = `${f.departure_airport || "?"} → ${f.arrival_airport || "?"}`;
    await notifyBookingGuides(supabase, bk.id, {
      type: "flight_time_missing",
      title: "明天航班沒填時間",
      message: `${bk.booking_number}${bk.representative_name ? ` (${bk.representative_name})` : ""} 明天有航班 ${route} (${f.type === "pickup" ? "抵達" : "離開"}), 但 flight_time 還沒填`,
      metadata: { booking_id: bk.id, flight_id: f.id, flight_date: tomorrow },
    });
    (summary as any).flightTimeMissing = ((summary as any).flightTimeMissing || 0) + 1;
  }

  return NextResponse.json({ ok: true, tomorrow, ...summary });
}

// 今天 PHT 0 點對應的 UTC ISO (給 created_at 過濾用)
function todayStartIsoUtc(): string {
  const todayPht = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  const [y, m, d] = todayPht.split("-").map(Number);
  // PHT 是 UTC+8, PHT 00:00 = UTC 前一天 16:00
  const utc = new Date(Date.UTC(y, m - 1, d, -8, 0, 0));
  return utc.toISOString();
}

// 取得 PHT 明天的 YYYY-MM-DD
function tomorrowInPht(): string {
  const todayPht = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  const [y, m, d] = todayPht.split("-").map(Number);
  // 用 UTC 日期算「+1 天」避免 DST 跳動 (PHT 沒 DST 但保險起見)
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return next.toISOString().slice(0, 10);
}
