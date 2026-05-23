import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { notifyBookingGuides } from "@/lib/notifications";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const dbSchema = (process.env.NEXT_PUBLIC_DB_SCHEMA || "public") as "public" | "dev";

function getSupabase() {
  return createClient(supabaseUrl, supabaseServiceKey, { db: { schema: dbSchema } });
}

const HANDLED_EVENTS = [
  "reservation/accommodation_changed",
  "reservation/dates_changed",
  "reservation/status_changed",
];

/**
 * Cloudbeds Webhook Endpoint
 *
 * Receives POST from Cloudbeds when a reservation changes.
 * Handled events:
 *   - reservation/accommodation_changed (room reassignment)
 *   - reservation/dates_changed (stay dates modified)
 *   - reservation/status_changed (confirmed, canceled, checked_in, etc.)
 *
 * On change:
 *   1. Re-fetch full reservation data from Cloudbeds API
 *   2. Update hotel_reservations in DB
 *   3. Write a notification record
 *   4. Push a LINE message to the staff group
 *   5. Push to Microsoft Teams (Power Automate webhook) — 雙軌備援，避免 LINE 月推播額度耗盡
 */
export async function POST(request: NextRequest) {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const event = body.event as string;
  const reservationID = body.reservationID || body.reservationId;

  if (!event || !reservationID || !HANDLED_EVENTS.includes(event)) {
    return NextResponse.json({ ok: true, skipped: true });
  }

  const supabase = getSupabase();

  // Find matching hotel_reservation records
  const { data: hotelReservations } = await supabase
    .from("hotel_reservations")
    .select("id, booking_id, cloudbed_reservation_id, reservation_data, property_id")
    .eq("cloudbed_reservation_id", String(reservationID));

  if (!hotelReservations || hotelReservations.length === 0) {
    return NextResponse.json({ ok: true, skipped: true, reason: "reservation not tracked" });
  }

  const apiKey = process.env.CLOUDBEDS_API_KEY;
  const baseUrl = process.env.CLOUDBEDS_BASE_URL || "https://hotels.cloudbeds.com/api/v1.2";
  // Cloudbeds webhook payload includes propertyID
  const propertyId = body.propertyID || body.propertyId || hotelReservations[0]?.property_id;

  if (!apiKey) {
    return NextResponse.json({ error: "CLOUDBEDS_API_KEY not configured" }, { status: 500 });
  }

  // Get LINE group ID + Teams webhook URL from ai_config
  const { data: aiConfig } = await supabase
    .from("ai_config")
    .select("notify_group_id, teams_webhook_url")
    .limit(1)
    .single();
  const lineGroupId = aiConfig?.notify_group_id;
  const teamsWebhookUrl = aiConfig?.teams_webhook_url;

  // Fetch latest reservation data from Cloudbeds
  const pid = propertyId ? `propertyID=${propertyId}&` : "";
  let newData: any;
  try {
    const res = await fetch(
      `${baseUrl}/getReservation?${pid}reservationID=${reservationID}`,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
      }
    );
    const json = await res.json();
    if (!json.success) {
      return NextResponse.json({ error: json.message || "Failed to fetch" }, { status: 500 });
    }
    newData = json.data;
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }

  for (const hr of hotelReservations) {
    const oldData = hr.reservation_data || {};

    // Update reservation_data
    await supabase
      .from("hotel_reservations")
      .update({
        reservation_data: newData,
        last_synced_at: new Date().toISOString(),
      })
      .eq("id", hr.id);

    // Get booking info for notification context
    const { data: booking } = await supabase
      .from("bookings")
      .select("booking_number, representative_name")
      .eq("id", hr.booking_id)
      .single();

    const bookingLabel = booking
      ? `${booking.booking_number} (${booking.representative_name})`
      : hr.booking_id;

    // Build notification based on event type
    let title = "";
    let message = "";
    let lineText = "";
    let notificationType = "";
    let metadata: Record<string, any> = { reservation_id: reservationID };

    if (event === "reservation/accommodation_changed") {
      const oldRoom = oldData.assigned?.[0]?.roomName || null;
      const newRoom = newData.assigned?.[0]?.roomName || null;
      const oldRoomType = oldData.assigned?.[0]?.roomTypeName || null;
      const newRoomType = newData.assigned?.[0]?.roomTypeName || null;

      if (oldRoom === newRoom && oldRoomType === newRoomType) continue;

      title = "Room Change Detected";
      message = `Reservation ${reservationID} — ${bookingLabel}\n`
        + `Room: ${oldRoom || "?"} → ${newRoom || "?"}\n`
        + `Type: ${oldRoomType || "?"} → ${newRoomType || "?"}`;
      notificationType = "room_change";
      metadata = { ...metadata, old_room: oldRoom, new_room: newRoom, old_room_type: oldRoomType, new_room_type: newRoomType };
      lineText = `🏨 換房通知\n\n`
        + `訂單: ${bookingLabel}\n`
        + `Cloudbeds ID: ${reservationID}\n`
        + `原房間: ${oldRoom || "?"} (${oldRoomType || "?"})\n`
        + `新房間: ${newRoom || "?"} (${newRoomType || "?"})\n`
        + `日期: ${newData.startDate || "?"} ~ ${newData.endDate || "?"}`;

    } else if (event === "reservation/dates_changed") {
      const oldStart = oldData.startDate;
      const oldEnd = oldData.endDate;
      const newStart = newData.startDate;
      const newEnd = newData.endDate;

      if (oldStart === newStart && oldEnd === newEnd) continue;

      title = "Dates Changed";
      message = `Reservation ${reservationID} — ${bookingLabel}\n`
        + `Dates: ${oldStart || "?"} ~ ${oldEnd || "?"} → ${newStart || "?"} ~ ${newEnd || "?"}`;
      notificationType = "dates_change";
      metadata = { ...metadata, old_start: oldStart, old_end: oldEnd, new_start: newStart, new_end: newEnd };
      lineText = `📅 日期變更通知\n\n`
        + `訂單: ${bookingLabel}\n`
        + `Cloudbeds ID: ${reservationID}\n`
        + `原日期: ${oldStart || "?"} ~ ${oldEnd || "?"}\n`
        + `新日期: ${newStart || "?"} ~ ${newEnd || "?"}`;

    } else if (event === "reservation/status_changed") {
      const oldStatus = oldData.status;
      const newStatus = newData.status;

      if (oldStatus === newStatus) continue;

      title = "Status Changed";
      message = `Reservation ${reservationID} — ${bookingLabel}\n`
        + `Status: ${oldStatus || "?"} → ${newStatus || "?"}`;
      notificationType = "status_change";
      metadata = { ...metadata, old_status: oldStatus, new_status: newStatus };
      lineText = `📋 狀態變更通知\n\n`
        + `訂單: ${bookingLabel}\n`
        + `Cloudbeds ID: ${reservationID}\n`
        + `原狀態: ${oldStatus || "?"}\n`
        + `新狀態: ${newStatus || "?"}`;
    }

    if (!title) continue;

    // 通知這筆 booking 上的所有導遊 (有後台帳號的)
    if (hr.booking_id) {
      await notifyBookingGuides(supabase, hr.booking_id, {
        type: notificationType,
        title,
        message,
        hotel_reservation_id: hr.id,
        metadata,
      });
    }

    // Push LINE + Teams 並行（任一失敗不影響另一邊）
    if (lineText) {
      const [teamsTitle, ...teamsBodyLines] = lineText.split("\n\n");
      const teamsText = teamsBodyLines.join("\n\n");
      await Promise.allSettled([
        lineGroupId ? pushLineMessage(lineGroupId, lineText) : Promise.resolve(),
        teamsWebhookUrl ? pushTeamsMessage(teamsWebhookUrl, teamsTitle, teamsText) : Promise.resolve(),
      ]);
    }
  }

  return NextResponse.json({ ok: true, processed: hotelReservations.length });
}

async function pushLineMessage(groupId: string, text: string) {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token) {
    console.error("LINE_CHANNEL_ACCESS_TOKEN not set, skipping LINE push");
    return;
  }

  try {
    const res = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        to: groupId,
        messages: [{ type: "text", text }],
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      console.error("LINE push failed:", res.status, err);
    }
  } catch (err) {
    console.error("LINE push error:", err);
  }
}

// Power Automate flow trigger — flow 的 "Post card in a chat or channel" 直接消費 AdaptiveCard JSON
async function pushTeamsMessage(webhookUrl: string, title: string, text: string) {
  const card = {
    type: "AdaptiveCard",
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    version: "1.4",
    body: [
      { type: "TextBlock", size: "Large", weight: "Bolder", text: title, wrap: true },
      { type: "TextBlock", text, wrap: true, spacing: "Medium" },
    ],
  };
  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(card),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      let host = "unknown";
      try { host = new URL(webhookUrl).host; } catch {}
      console.error(`Teams push failed host=${host} status=${res.status} body=${body.slice(0, 200)}`);
    }
  } catch (err) {
    console.error("Teams push error:", err);
  }
}

// GET for health check / webhook verification
export async function GET() {
  return NextResponse.json({ status: "ok", endpoint: "cloudbeds-webhook" });
}
