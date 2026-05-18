// 同步 HTT 那邊的當前狀態回 ENGO (對帳 + 偵測刪除/改動)
//
// POST /api/htt/pushes/[id]/sync → 打 HTT API 抓最新狀態, 寫到 htt_pushes.htt_actual_state
// 只對 status='pushed' 有意義; draft 沒有 htt_booking_id 不用同步.
//
// 比對邏輯放前端: ENGO 自己存的 (pax_count, status='pushed') vs htt_actual_state 顯示差異.

import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import {
  getValidToken,
  HTT_BASE_URL,
  HTT_API_KEY,
  HttApiError,
  HttCredentialsMissingError,
} from "@/lib/htt";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  // Auth
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data: me } = await supabase
    .from("backoffice_users")
    .select("id, htt_email")
    .eq("auth_user_id", user.id)
    .single();
  if (!me) return NextResponse.json({ error: "user not found" }, { status: 401 });
  if (!me.htt_email) {
    return NextResponse.json({ error: "請先設定 HTT 帳號" }, { status: 400 });
  }

  const svc = await createServiceClient();
  const { data: push, error: pErr } = await svc
    .from("htt_pushes")
    .select("id, status, htt_booking_id")
    .eq("id", id)
    .single();
  if (pErr || !push) return NextResponse.json({ error: "push not found" }, { status: 404 });
  // pushed 跟 pushed_partial 都需要 sync — partial 尤其要 (確認 HTT 端 guests 補了沒)
  if (!["pushed", "pushed_partial"].includes(push.status) || !push.htt_booking_id) {
    return NextResponse.json({ error: "draft 還沒推, 不用同步" }, { status: 400 });
  }

  // 拿 token
  let token: string;
  try {
    token = await getValidToken(me.id);
  } catch (e) {
    if (e instanceof HttCredentialsMissingError) {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    if (e instanceof HttApiError) {
      return NextResponse.json({ error: `HTT 登入失敗: ${e.message}` }, { status: 502 });
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : "unknown" }, { status: 500 });
  }

  // 抓 HTT booking 當前狀態 (含 route_id, HTT 那邊可能改路線)
  const bRes = await fetch(
    `${HTT_BASE_URL}/rest/v1/bookings?id=eq.${push.htt_booking_id}&select=id,booking_number,status,tour_date,tour_time,pax_count,is_private,boat_type,billing_to,route_id,deleted_at,updated_at`,
    { headers: { apikey: HTT_API_KEY, Authorization: `Bearer ${token}` } }
  );
  if (!bRes.ok) {
    return NextResponse.json({ error: `HTT 查詢失敗 (${bRes.status})` }, { status: 502 });
  }
  const rows = await bRes.json();
  const httBooking = rows[0] || null;

  // 抓 guests + 加總 total_amount (HTT 那邊改 private/route 後價格會跟著變)
  let actualGuestCount: number | null = null;
  let actualTotalAmount: number | null = null;
  if (httBooking && !httBooking.deleted_at) {
    const gRes = await fetch(
      `${HTT_BASE_URL}/rest/v1/guests?booking_id=eq.${push.htt_booking_id}&select=id,tour_rate,lagoon_fee,etdf_fee`,
      { headers: { apikey: HTT_API_KEY, Authorization: `Bearer ${token}` } }
    );
    if (gRes.ok) {
      const gs = await gRes.json();
      if (Array.isArray(gs)) {
        actualGuestCount = gs.length;
        actualTotalAmount = gs.reduce(
          (s, g) => s + Number(g.tour_rate ?? 0) + Number(g.lagoon_fee ?? 0) + Number(g.etdf_fee ?? 0),
          0,
        );
      }
    }
  }

  // 抓 route name (顯示 Tour 字母用; HTT 那邊改路線後字母會變)
  let actualRouteName: string | null = null;
  if (httBooking?.route_id) {
    const rRes = await fetch(
      `${HTT_BASE_URL}/rest/v1/routes?id=eq.${httBooking.route_id}&select=name`,
      { headers: { apikey: HTT_API_KEY, Authorization: `Bearer ${token}` } }
    );
    if (rRes.ok) {
      const rs = await rRes.json();
      actualRouteName = rs[0]?.name ?? null;
    }
  }

  // 整理 actual_state — 不存在 (404 / 0 rows) 就標 "missing"
  const actualState = httBooking
    ? {
        status: httBooking.status,
        tour_date: httBooking.tour_date,
        tour_time: httBooking.tour_time,
        pax_count: httBooking.pax_count,
        guest_count: actualGuestCount,    // 實際 guests 表算的人數
        is_private: httBooking.is_private,
        boat_type: httBooking.boat_type,
        billing_to: httBooking.billing_to,
        route_id: httBooking.route_id,
        route_name: actualRouteName,
        total_amount: actualTotalAmount,
        deleted_at: httBooking.deleted_at,
        htt_updated_at: httBooking.updated_at,
      }
    : { missing: true };

  const now = new Date().toISOString();
  const { data: updated, error: uErr } = await svc
    .from("htt_pushes")
    .update({ htt_synced_at: now, htt_actual_state: actualState })
    .eq("id", id)
    .select()
    .single();

  if (uErr) return NextResponse.json({ error: uErr.message }, { status: 500 });
  return NextResponse.json({ success: true, push: updated, actual: actualState });
}
