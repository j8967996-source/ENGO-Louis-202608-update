// HTT push 單筆編輯 / 刪除
//
// PATCH  /api/htt/pushes/[id] → 編輯 draft (status='draft' 才能編)
// DELETE /api/htt/pushes/[id] → 刪除 draft (status='draft' 才能刪; pushed 不可刪除)

import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";

interface UpdateBody {
  tour_date?: string;
  tour_time?: string;
  route_id?: string | null;
  route_name?: string | null;
  boat_type?: "Bangka" | "Speedboat" | null;
  is_private?: boolean | null;
  guests?: { name: string; age: number | null; gender: "M" | "F" | null; source_booking_id?: string | null }[];
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: UpdateBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const svc = await createServiceClient();

  // 先抓 record 確認是 draft
  const { data: current, error: gErr } = await svc
    .from("htt_pushes")
    .select("status")
    .eq("id", id)
    .single();
  if (gErr || !current) {
    return NextResponse.json({ error: "push not found" }, { status: 404 });
  }
  if (current.status !== "draft") {
    return NextResponse.json({ error: "已推到 HTT 的紀錄不能在 ENGO 編輯" }, { status: 409 });
  }

  // 整理只更新使用者有給的欄位
  const update: Record<string, unknown> = {};
  if (body.tour_date !== undefined) update.tour_date = body.tour_date;
  if (body.tour_time !== undefined) update.tour_time = body.tour_time;
  if (body.route_id !== undefined) update.route_id = body.route_id;
  if (body.route_name !== undefined) update.route_name = body.route_name;
  if (body.boat_type !== undefined) update.boat_type = body.boat_type;
  if (body.is_private !== undefined) update.is_private = body.is_private;

  if (body.guests !== undefined) {
    if (!Array.isArray(body.guests) || body.guests.length === 0) {
      return NextResponse.json({ error: "guests 至少要 1 位" }, { status: 400 });
    }
    const cleaned = body.guests
      .map((g) => ({
        name: String(g.name || "").trim(),
        age: typeof g.age === "number" ? g.age : null,
        gender: g.gender === "M" || g.gender === "F" ? g.gender : null,
        source_booking_id: g.source_booking_id ?? null,
      }))
      .filter((g) => g.name.length > 0);
    if (cleaned.length === 0) {
      return NextResponse.json({ error: "guests 不能全是空白" }, { status: 400 });
    }
    update.guests = cleaned;
    update.pax_count = cleaned.length;
  }

  const { data, error } = await svc
    .from("htt_pushes")
    .update(update)
    .eq("id", id)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ push: data });
}

// DELETE 規則:
//   - draft 永遠可刪
//   - pushing 不能刪 (有 push request 進行中, 應該等狀態定下來再決定)
//   - pushed / pushed_partial 只有當 sync 偵測到 HTT 端已刪 (htt_actual_state.deleted_at 有值 或 missing)
//     才能刪 — 避免使用者誤刪 ENGO 紀錄但 HTT 那筆還在, 變成失蹤
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const svc = await createServiceClient();
  const { data: current } = await svc
    .from("htt_pushes")
    .select("status, htt_actual_state")
    .eq("id", id)
    .single();
  if (!current) return NextResponse.json({ error: "push not found" }, { status: 404 });

  if (current.status === "pushing") {
    return NextResponse.json(
      { error: "Pushing 中的紀錄不能刪. 等 push 完成 (pushed / pushed_partial) 再說." },
      { status: 409 }
    );
  }
  if (current.status === "pushed" || current.status === "pushed_partial") {
    const a = current.htt_actual_state as { missing?: boolean; deleted_at?: string | null } | null;
    const httGone = !!a && (a.missing || !!a.deleted_at);
    if (!httGone) {
      return NextResponse.json(
        { error: "Pushed 紀錄不能直接刪. 要刪請先去 HTT 後台刪那筆 booking, 回來 sync 確認 HTT 端真的不在了, 再刪 ENGO 這邊." },
        { status: 409 }
      );
    }
  }

  const { error } = await svc.from("htt_pushes").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
