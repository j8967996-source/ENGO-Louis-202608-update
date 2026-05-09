// GET /api/cloudbeds/rate?room_type_id=<uuid>&check_in=YYYY-MM-DD&check_out=YYYY-MM-DD
//
// 流程:
//   1. 從 hotel_room_types 拿 cloudbeds_room_type_id + property (含 cloudbeds_property_id +
//      cloudbeds_rate_plan_name + contract_discount) + fallback_price
//   2. 若 cloudbeds_property_id / room_type_id 都有 → 打 Cloudbeds /getRatePlans
//      (含 cache, 帶 ratePlanName 區分通路 — name 屬於飯店層級, 不是房型層級)
//      否則 → 用 fallback_price
//   3. 套合約折扣 (contract_discount) 算成本
//   4. 回傳 rate_per_night, our_cost (= rate × discount), source
//
// 給客製報價 / admin 試算用. 客服頁不直接打這個 (不應該知道 cost),
// 改用 server action 包一層, 只回 final price.

import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getRate, isConfigured } from "@/lib/cloudbeds";

interface RoomLookup {
  cloudbeds_room_type_id: string | null;
  fallback_price: number;
  ccy: string;
  pax_per_room: number;
  hotel_properties: {
    cloudbeds_property_id: string | null;
    cloudbeds_rate_plan_name: string | null;
    contract_discount: number;
    name: string;
  } | null;
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const roomTypeId = sp.get("room_type_id");
  const checkIn = sp.get("check_in");
  const checkOut = sp.get("check_out");

  if (!roomTypeId || !checkIn || !checkOut) {
    return NextResponse.json(
      { error: "room_type_id, check_in, check_out required" },
      { status: 400 },
    );
  }

  const supabase = await createServiceClient();
  const { data, error } = await supabase
    .from("hotel_room_types")
    .select(
      "cloudbeds_room_type_id, fallback_price, ccy, pax_per_room, hotel_properties!inner(cloudbeds_property_id, cloudbeds_rate_plan_name, contract_discount, name)",
    )
    .eq("id", roomTypeId)
    .maybeSingle<RoomLookup>();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Room type not found" }, { status: 404 });
  }

  const property = data.hotel_properties;
  const contractDiscount = Number(property?.contract_discount ?? 1);
  const fallback = Number(data.fallback_price);

  const canFetchLive =
    isConfigured() && property?.cloudbeds_property_id && data.cloudbeds_room_type_id;

  let rate = fallback;
  let source: "cloudbeds_cache" | "cloudbeds_api" | "fallback" = "fallback";
  let warning: string | undefined;

  if (canFetchLive) {
    try {
      const r = await getRate({
        propertyId: property!.cloudbeds_property_id!,
        roomTypeId: data.cloudbeds_room_type_id!,
        ratePlanName: property?.cloudbeds_rate_plan_name || undefined,
        checkIn,
        checkOut,
      });
      rate = r.ratePerNight;
      source = r.source === "cache" ? "cloudbeds_cache" : "cloudbeds_api";
    } catch (err) {
      warning = `Cloudbeds 抓不到, 用 fallback: ${(err as Error).message}`;
    }
  } else if (!isConfigured()) {
    warning = "CLOUDBEDS_API_KEY 未設, 用 fallback";
  } else {
    warning = "此房型尚未對應 Cloudbeds property/room_type, 用 fallback";
  }

  const ourCost = Math.round(rate * contractDiscount * 100) / 100;
  const perPaxCost = Math.round((ourCost / data.pax_per_room) * 100) / 100;

  return NextResponse.json({
    rate_per_night: rate,           // 整間房 / 每晚 牌價
    contract_discount: contractDiscount,
    our_cost_per_night: ourCost,    // 套折扣後 / 每晚 / 整間房
    per_pax_per_night: perPaxCost,  // 每人每晚成本
    pax_per_room: data.pax_per_room,
    ccy: data.ccy,
    source,
    warning,
  });
}
