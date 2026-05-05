// 把 draft push 到 HTT, status: draft → pushed
//
// 流程:
//   1. 載入 htt_pushes record (必須 status='draft')
//   2. 拿 user 的 HTT token
//   3. 撈 price_conditions 算金額
//   4. 撈 route name + default_lagoon_fee
//   5. 建 HTT booking header (status="Open" 直接送出, 不經 On Hold)
//   6. 建 HTT guests
//   7. 更新 htt_pushes: status='pushed', htt_booking_id, htt_booking_number, ...

import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import {
  getValidToken,
  createBookingHeader,
  createBookingGuests,
  HTT_BASE_URL,
  HTT_API_KEY,
  HTT_PRICELIST_ID,
  DEFAULT_NATIONALITY,
  HttApiError,
  HttCredentialsMissingError,
  type HttGuestInput,
} from "@/lib/htt";

interface PriceCondition {
  scale_from: number;
  scale_to: number | null;
  price: number;
  commission: number;
}

interface DraftRow {
  id: string;
  booking_id: string | null;
  group_id: string | null;
  status: string;
  tour_date: string;
  tour_time: string;
  route_id: string | null;
  boat_type: string | null;
  is_private: boolean | null;
  guests: { name: string; age: number | null; gender: "M" | "F" | null; source_booking_id?: string | null }[];
}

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
    .select("id, username, htt_email")
    .eq("auth_user_id", user.id)
    .single();
  if (!me) return NextResponse.json({ error: "user not found" }, { status: 401 });
  if (!me.htt_email) {
    return NextResponse.json(
      { error: "請先到 Users 頁設定 HTT 帳號" },
      { status: 400 }
    );
  }

  const svc = await createServiceClient();

  // 抓 draft
  const { data: draft, error: dErr } = await svc
    .from("htt_pushes")
    .select("*")
    .eq("id", id)
    .single();
  if (dErr || !draft) {
    return NextResponse.json({ error: "push not found" }, { status: 404 });
  }
  const d = draft as DraftRow;
  if (d.status !== "draft") {
    return NextResponse.json({ error: "this push is already pushed to HTT" }, { status: 409 });
  }
  if (!d.tour_date || !d.tour_time || !d.route_id || !d.boat_type || d.is_private === null) {
    return NextResponse.json(
      { error: "draft 缺欄位 (route / boat / private 都必填), 請編輯後再推" },
      { status: 400 }
    );
  }
  if (!Array.isArray(d.guests) || d.guests.length === 0) {
    return NextResponse.json({ error: "draft 沒名單" }, { status: 400 });
  }

  // 拿 booking_number / group_number 當 payment_reference
  let paymentReference = "ENGO";
  if (d.booking_id) {
    const { data: b } = await svc.from("bookings").select("booking_number").eq("id", d.booking_id).single();
    if (b?.booking_number) paymentReference = b.booking_number;
  } else if (d.group_id) {
    const { data: g } = await svc.from("groups").select("group_number").eq("id", d.group_id).single();
    if (g?.group_number) paymentReference = g.group_number;
  }

  // Repeater 偵測: 撈同 booking/group 內、tour_date 比這次更早、已 pushed 的紀錄, 收集所有名字
  // 這次 guest 名字若在歷史名單裡 → is_repeater = "Yes" + etdf_fee = 0
  const earlierQuery = svc
    .from("htt_pushes")
    .select("guests, tour_date")
    .eq("status", "pushed")
    .lt("tour_date", d.tour_date);
  const { data: earlierRows } = d.booking_id
    ? await earlierQuery.eq("booking_id", d.booking_id)
    : await earlierQuery.eq("group_id", d.group_id!);
  const previousNames = new Set<string>();
  for (const row of earlierRows || []) {
    for (const g of (row.guests as { name?: string }[]) || []) {
      if (g.name) previousNames.add(g.name.trim().toLowerCase());
    }
  }

  // HTT token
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

  // 抓 route name + default_lagoon_fee
  const routeRes = await fetch(
    `${HTT_BASE_URL}/rest/v1/routes?select=name,default_lagoon_fee&id=eq.${d.route_id}`,
    { headers: { apikey: HTT_API_KEY, Authorization: `Bearer ${token}` } }
  );
  const routeRows: { name?: string; default_lagoon_fee?: number }[] = routeRes.ok ? await routeRes.json() : [];
  const routeName = routeRows[0]?.name ?? null;
  const lagoonFee = routeRows[0]?.default_lagoon_fee ?? 0;

  // price_conditions (ENGO source 用 TA pricelist, 比 STANDARD 便宜)
  const tourType = d.is_private ? "Private" : "Joiner";
  const priceUrl =
    `${HTT_BASE_URL}/rest/v1/price_conditions` +
    `?select=scale_from,scale_to,price,commission` +
    `&pricelist_id=eq.${HTT_PRICELIST_ID}` +
    `&route_id=eq.${d.route_id}&boat_type=eq.${d.boat_type}&tour_type=eq.${tourType}` +
    `&valid_from=lte.${d.tour_date}&valid_to=gte.${d.tour_date}`;
  const priceRes = await fetch(priceUrl, {
    headers: { apikey: HTT_API_KEY, Authorization: `Bearer ${token}` },
  });
  if (!priceRes.ok) {
    return NextResponse.json({ error: `抓 price_conditions 失敗 (${priceRes.status})` }, { status: 502 });
  }
  const allPrices: PriceCondition[] = await priceRes.json();
  const pax = d.guests.length;
  const matched = allPrices.find(
    (p) => p.scale_from <= pax && (p.scale_to === null || p.scale_to === undefined || pax <= p.scale_to)
  );
  if (!matched) {
    return NextResponse.json(
      { error: `找不到 ${pax} 人 ${tourType}/${d.boat_type} 在 ${d.tour_date} 的 STANDARD 報價` },
      { status: 400 }
    );
  }
  const tourRate = matched.price;
  const commission = matched.commission ?? 0;
  const etdfFee = 0;
  const totalAmount = (tourRate + lagoonFee + etdfFee) * pax;

  // 建 HTT booking header (status="Open" 直接正式送出, 不經過 On Hold)
  let httBooking;
  try {
    httBooking = await createBookingHeader(token, {
      tour_date: d.tour_date,
      tour_time: d.tour_time,
      route_id: d.route_id,
      pax_count: pax,
      boat_type: d.boat_type as "Bangka" | "Speedboat",
      is_private: d.is_private,
      // ENGO source 在 HTT 那邊 default_billing_to = "ENGO" (對到他們的客戶/SOA 帳)
      billing_to: "ENGO",
      // ENGO source 走 SOA (對帳單記帳, 不走金流)
      payment_method: "SOA",
      payment_reference: paymentReference,
      created_by: me.htt_email,
    });
  } catch (e) {
    if (e instanceof HttApiError) {
      return NextResponse.json({ error: `HTT 建 booking 失敗: ${e.message}` }, { status: 502 });
    }
    throw e;
  }
  const httBookingId = httBooking.id;
  const httBookingNumber = (httBooking as { booking_number?: string }).booking_number ?? null;

  // 建 HTT guests
  // - gender: ENGO 'M'/'F' → HTT 'Male'/'Female' (HTT UI dropdown 對齊)
  // - is_repeater: 名字在更早 push 出現過 → "Yes" (HTT 端 ETDF 不收費)
  const guestPayload: HttGuestInput[] = d.guests.map((g, idx) => {
    const isRepeater = previousNames.has(g.name.trim().toLowerCase());
    return {
      name: g.name,
      age: g.age,
      gender: g.gender === "M" ? "Male" : g.gender === "F" ? "Female" : null,
      nationality: DEFAULT_NATIONALITY,
      is_repeater: isRepeater ? "Yes" : null,
      etdf_fee: isRepeater ? 0 : etdfFee,    // repeater ETDF 免費
      lagoon_fee: lagoonFee,
      tour_rate: tourRate,
      commission,
      sequence: idx + 1,
    };
  });
  try {
    await createBookingGuests(token, httBookingId, guestPayload);
  } catch (e) {
    if (e instanceof HttApiError) {
      return NextResponse.json(
        {
          error: `HTT booking ${httBookingId} 已建但 guests 失敗: ${e.message}`,
          partial_htt_booking_id: httBookingId,
        },
        { status: 502 }
      );
    }
    throw e;
  }

  // 寫回 htt_pushes
  const now = new Date().toISOString();
  const { data: updated, error: updErr } = await svc
    .from("htt_pushes")
    .update({
      status: "pushed",
      htt_booking_id: httBookingId,
      htt_booking_number: httBookingNumber,
      route_name: routeName,
      pushed_at: now,
      pushed_by: me.username,
      pax_count: pax,
      total_amount: totalAmount,
    })
    .eq("id", id)
    .select()
    .single();

  if (updErr) {
    return NextResponse.json(
      {
        error: `HTT 建好了 (${httBookingId}) 但 ENGO 寫回失敗: ${updErr.message}`,
        htt_booking_id: httBookingId,
      },
      { status: 500 }
    );
  }

  return NextResponse.json({
    success: true,
    push: updated,
    htt_booking_id: httBookingId,
    htt_booking_number: httBookingNumber,
    pax_count: pax,
    total_amount: totalAmount,
  });
}
