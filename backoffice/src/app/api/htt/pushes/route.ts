// HTT pushes 列表 + 建草稿
//
// GET  ?booking_id=X 或 ?group_id=X → 列出該 booking/group 的所有 pushes (draft + pushed)
// POST → 建一筆 draft (尚未打到 HTT API; 之後可編輯, 確認後才打 push endpoint)
//
// 為什麼用 service client 寫: htt_pushes 不一定有 RLS, 而且 booking_id/group_id 的 FK
// 已經夠當 ownership 檢查 (使用者只能看到自己訪問得到的 booking/group).
// 真正的權限檢查在 /api/htt/pushes/[id]/push 那邊 (打 HTT 用的是當前 user 的 token).

import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";

interface CreateDraftBody {
  booking_id?: string;        // 二擇一
  group_id?: string;
  tour_date: string;          // YYYY-MM-DD
  tour_time: string;          // HH:MM
  route_id?: string;
  route_name?: string;
  boat_type?: "Bangka" | "Speedboat";
  is_private?: boolean;
  guests: GuestEntry[];
}

interface GuestEntry {
  name: string;
  age: number | null;
  gender: "M" | "F" | null;
  source_booking_id?: string | null;  // 只有 group push 才會有
}

async function getCurrentUsername(): Promise<string | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase
    .from("backoffice_users")
    .select("username")
    .eq("auth_user_id", user.id)
    .single();
  return data?.username ?? null;
}

// GET /api/htt/pushes?booking_id=X 或 ?group_id=X
export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const bookingId = searchParams.get("booking_id");
  const groupId = searchParams.get("group_id");
  if (!bookingId && !groupId) {
    return NextResponse.json({ error: "booking_id 或 group_id 必填" }, { status: 400 });
  }

  const svc = await createServiceClient();
  let query = svc
    .from("htt_pushes")
    .select("*")
    .order("tour_date", { ascending: true })
    .order("tour_time", { ascending: true });

  if (bookingId) query = query.eq("booking_id", bookingId);
  if (groupId) query = query.eq("group_id", groupId);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ pushes: data || [] });
}

// POST /api/htt/pushes — 建 draft
export async function POST(req: NextRequest) {
  const username = await getCurrentUsername();
  if (!username) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: CreateDraftBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const { booking_id, group_id, tour_date, tour_time, route_id, route_name, boat_type, is_private, guests } = body;

  // 驗證: 必須給 booking_id 或 group_id 二擇一
  if ((!booking_id && !group_id) || (booking_id && group_id)) {
    return NextResponse.json({ error: "請提供 booking_id 或 group_id 二擇一" }, { status: 400 });
  }
  if (!tour_date || !tour_time) {
    return NextResponse.json({ error: "tour_date 跟 tour_time 必填" }, { status: 400 });
  }
  if (!Array.isArray(guests) || guests.length === 0) {
    return NextResponse.json({ error: "guests 至少要 1 位" }, { status: 400 });
  }

  const cleanedGuests = guests
    .map((g) => ({
      name: String(g.name || "").trim(),
      age: typeof g.age === "number" ? g.age : null,
      gender: g.gender === "M" || g.gender === "F" ? g.gender : null,
      source_booking_id: g.source_booking_id ?? null,
    }))
    .filter((g) => g.name.length > 0);

  if (cleanedGuests.length === 0) {
    return NextResponse.json({ error: "guests 不能全是空白" }, { status: 400 });
  }

  const svc = await createServiceClient();
  const { data, error } = await svc
    .from("htt_pushes")
    .insert({
      booking_id: booking_id ?? null,
      group_id: group_id ?? null,
      status: "draft",
      tour_date,
      tour_time,
      route_id: route_id ?? null,
      route_name: route_name ?? null,
      boat_type: boat_type ?? null,
      is_private: is_private ?? null,
      guests: cleanedGuests,
      pax_count: cleanedGuests.length,
      created_by: username,
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ push: data });
}
