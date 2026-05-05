// 把 draft push 到 HTT.
//
// 狀態機:
//   draft  → atomic claim → pushing  (race lock; 同一 draft 被同時點兩次只會有一個過)
//   pushing → revert      → draft    (HTT 還沒被改動的失敗 (token/lookup/header))
//   pushing → mid-flight write of htt_booking_id (header 已建好, guests 還沒)
//   pushing → pushed_partial         (header 建好但 guests 失敗 — 需要人工去 HTT 處理)
//   pushing → pushed                 (header + guests + ENGO 寫回 全部成功)
//
// 為什麼要這個狀態機:
//   1. 不加 'pushing' lock → 雙擊或兩個 tab 各自看到 status='draft' 都會打 HTT, 產生兩筆.
//   2. guests 失敗時 status 留在 draft → user 再按一次又建了一筆 HTT booking.
//      改成 'pushed_partial' + 寫 htt_booking_id, 不能再 push, 強迫人工處理.

import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import {
  getValidToken,
  createBookingHeader,
  createBookingGuests,
  HTT_BASE_URL,
  HTT_API_KEY,
  HTT_PRICELIST_ID,
  HTT_ETDF_FEE_DEFAULT,
  DEFAULT_NATIONALITY,
  HttApiError,
  HttCredentialsMissingError,
  type HttGuestInput,
} from "@/lib/htt";

// 用 ReturnType 推 — 專案的 client 是雙 schema ("public" | "dev"), 不是預設的 "public"
type Svc = Awaited<ReturnType<typeof createServiceClient>>;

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

// 在 HTT 還沒被動到的失敗 → 把 status 從 'pushing' 還回 'draft', 讓 user 修一修再推.
async function revertToDraft(svc: Svc, id: string) {
  await svc.from("htt_pushes").update({ status: "draft" }).eq("id", id).eq("status", "pushing");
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

  // === Atomic claim: draft → pushing ===
  // 只有 status='draft' 的 row 會被 update 成 'pushing'. 兩個並發 request 只會有一個拿到 row.
  const { data: claimed, error: claimErr } = await svc
    .from("htt_pushes")
    .update({ status: "pushing" })
    .eq("id", id)
    .eq("status", "draft")
    .select("*")
    .maybeSingle();
  if (claimErr) {
    return NextResponse.json({ error: claimErr.message }, { status: 500 });
  }
  if (!claimed) {
    // 沒搶到, 區分是「不存在」還是「狀態不對」
    const { data: existing } = await svc
      .from("htt_pushes")
      .select("status, htt_booking_id")
      .eq("id", id)
      .maybeSingle();
    if (!existing) return NextResponse.json({ error: "push not found" }, { status: 404 });
    return NextResponse.json(
      {
        error: `不能推送, 目前狀態是 '${existing.status}' (僅 'draft' 可推)`,
        status: existing.status,
        htt_booking_id: existing.htt_booking_id,
      },
      { status: 409 }
    );
  }
  const d = claimed as DraftRow;

  // === 從這裡開始, 任何失敗在打 HTT 之前都要 revertToDraft. ===

  // 必填欄位
  if (!d.tour_date || !d.tour_time || !d.route_id || !d.boat_type || d.is_private === null) {
    await revertToDraft(svc, id);
    return NextResponse.json(
      { error: "draft 缺欄位 (route / boat / private 都必填), 請編輯後再推" },
      { status: 400 }
    );
  }
  if (!Array.isArray(d.guests) || d.guests.length === 0) {
    await revertToDraft(svc, id);
    return NextResponse.json({ error: "draft 沒名單" }, { status: 400 });
  }

  // 拿 booking_number / group_number 當 payment_reference (對帳必要 — 沒 number 不能推)
  let paymentReference: string | null = null;
  if (d.booking_id) {
    const { data: b } = await svc.from("bookings").select("booking_number").eq("id", d.booking_id).single();
    paymentReference = b?.booking_number ?? null;
  } else if (d.group_id) {
    const { data: g } = await svc.from("groups").select("group_number").eq("id", d.group_id).single();
    paymentReference = g?.group_number ?? null;
  }
  if (!paymentReference) {
    await revertToDraft(svc, id);
    return NextResponse.json(
      { error: "找不到 booking_number / group_number, 不能推 (HTT 對帳需要 reference)" },
      { status: 500 }
    );
  }

  // Repeater 偵測: 撈同 booking/group 內、tour_date 比這次更早、已 pushed/pushed_partial 的紀錄
  const earlierQuery = svc
    .from("htt_pushes")
    .select("guests, tour_date")
    .in("status", ["pushed", "pushed_partial"])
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
    await revertToDraft(svc, id);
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
    await revertToDraft(svc, id);
    return NextResponse.json({ error: `抓 price_conditions 失敗 (${priceRes.status})` }, { status: 502 });
  }
  const allPrices: PriceCondition[] = await priceRes.json();
  const pax = d.guests.length;
  const matched = allPrices.find(
    (p) => p.scale_from <= pax && (p.scale_to === null || p.scale_to === undefined || pax <= p.scale_to)
  );
  if (!matched) {
    await revertToDraft(svc, id);
    return NextResponse.json(
      { error: `找不到 ${pax} 人 ${tourType}/${d.boat_type} 在 ${d.tour_date} 的 ${HTT_PRICELIST_ID} pricelist 報價` },
      { status: 400 }
    );
  }
  const tourRate = matched.price;
  const commission = matched.commission ?? 0;
  // ETDF (見 lib/htt.ts): non-repeater = 400, repeater = 0.
  // totalAmount 在下面 guest map 一邊跑 etdfFee 一邊累加 (因為每人不同, 不能直接 *pax)

  // === 建 HTT booking header (status="Open" 直接正式送出, 不經過 On Hold) ===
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
    await revertToDraft(svc, id);  // header 失敗 → HTT 端沒有資料, 安全 revert
    if (e instanceof HttApiError) {
      return NextResponse.json({ error: `HTT 建 booking 失敗: ${e.message}` }, { status: 502 });
    }
    throw e;
  }
  const httBookingId = httBooking.id;
  const httBookingNumber = (httBooking as { booking_number?: string }).booking_number ?? null;

  // === HTT booking 已建好. 立刻 ENGO 寫回 htt_booking_id, 即使後面失敗也能追蹤. ===
  await svc
    .from("htt_pushes")
    .update({
      htt_booking_id: httBookingId,
      htt_booking_number: httBookingNumber,
      route_name: routeName,
    })
    .eq("id", id);

  // === 建 HTT guests ===
  // - gender: ENGO 'M'/'F' → HTT 'Male'/'Female' (HTT UI dropdown 對齊)
  // - is_repeater: 名字在更早 push 出現過 → "Yes" + etdf_fee=0 (出團第二天起的回頭客免 ETDF)
  // - 非 repeater 一律 400 (即使是第二天才加的新客人)
  let totalAmount = 0;
  const guestPayload: HttGuestInput[] = d.guests.map((g, idx) => {
    const isRepeater = previousNames.has(g.name.trim().toLowerCase());
    const etdfFee = isRepeater ? 0 : HTT_ETDF_FEE_DEFAULT;
    totalAmount += tourRate + lagoonFee + etdfFee;
    return {
      name: g.name,
      age: g.age,
      gender: g.gender === "M" ? "Male" : g.gender === "F" ? "Female" : null,
      nationality: DEFAULT_NATIONALITY,
      is_repeater: isRepeater ? "Yes" : null,
      etdf_fee: etdfFee,
      lagoon_fee: lagoonFee,
      tour_rate: tourRate,
      commission,
      sequence: idx + 1,
    };
  });
  try {
    await createBookingGuests(token, httBookingId, guestPayload);
  } catch (e) {
    // header 已建好但 guests 失敗 → 留 'pushed_partial' (htt_booking_id 已寫回上面),
    // 不再讓 user push (避免重複建第二筆), 要去 HTT 後台處理 guests 或刪 booking 重來.
    await svc.from("htt_pushes").update({ status: "pushed_partial" }).eq("id", id);
    if (e instanceof HttApiError) {
      return NextResponse.json(
        {
          error: `HTT booking ${httBookingId} 已建但 guests 失敗: ${e.message} — 請到 HTT 後台補上 guests 或刪 booking 重來`,
          htt_booking_id: httBookingId,
          status: "pushed_partial",
        },
        { status: 502 }
      );
    }
    throw e;
  }

  // === 全部成功: pushing → pushed + 寫最終 metadata ===
  const now = new Date().toISOString();
  const { data: updated, error: updErr } = await svc
    .from("htt_pushes")
    .update({
      status: "pushed",
      pushed_at: now,
      pushed_by: me.username,
      pax_count: pax,
      total_amount: totalAmount,
    })
    .eq("id", id)
    .select()
    .single();

  if (updErr) {
    // HTT 已成功但 ENGO 最終寫回失敗 — htt_booking_id 已在 mid-flight 寫回, 至少不會孤兒
    return NextResponse.json(
      {
        error: `HTT 建好了 (${httBookingId}) 但 ENGO 最終寫回失敗: ${updErr.message}`,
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
