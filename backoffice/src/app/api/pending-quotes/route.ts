import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { isRole, type Role } from "@/lib/permissions";
import { money } from "@/lib/money";

// 可以審報價的角色（與待審頁 canReview 一致）
const REVIEWER_ROLES: Role[] = ["admin", "customer_service"];

// proxy.ts 的 matcher 排除了 api/，所以 API route 不會被 middleware 擋 —— 這裡要自己驗
async function requireReviewer() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "未登入" }, { status: 401 }) };

  const role = user.user_metadata?.role;
  if (!isRole(role) || !REVIEWER_ROLES.includes(role)) {
    return { error: NextResponse.json({ error: "沒有審核權限" }, { status: 403 }) };
  }
  return { username: (user.user_metadata?.username as string) || user.email || "backoffice" };
}

// 送 LINE 文字訊息給某位客人（token 從 ai_config 撈，與 api/quote/send 同一套）
async function pushLine(
  db: Awaited<ReturnType<typeof createServiceClient>>,
  text: string,
  to: string
) {
  const { data: config } = await db
    .from("ai_config")
    .select("line_channel_access_token")
    .limit(1)
    .single();
  if (!config?.line_channel_access_token) throw new Error("LINE config not found");

  const res = await fetch("https://api.line.me/v2/bot/message/push", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.line_channel_access_token}`,
    },
    body: JSON.stringify({ to, messages: [{ type: "text", text }] }),
  });
  if (!res.ok) throw new Error("LINE push failed: " + (await res.text()));
}

// 後台待審報價：核准（可改金額）送給客人，或駁回轉真人
export async function POST(req: NextRequest) {
  const auth = await requireReviewer();
  if ("error" in auth) return auth.error;

  const { id, action, final_price } = await req.json();
  if (!id || (action !== "approve" && action !== "reject")) {
    return NextResponse.json({ error: "缺少 id 或 action 不正確" }, { status: 400 });
  }

  // 有帶 final_price 就必須是合法正數。不能靜默 fallback 成 AI 原價 ——
  // 客服會以為送出的是自己改的金額，實際送的卻是另一個數字。
  const hasOverride = final_price !== undefined && final_price !== null;
  if (hasOverride && (typeof final_price !== "number" || !Number.isFinite(final_price) || final_price <= 0)) {
    return NextResponse.json({ error: "總價必須是大於 0 的數字" }, { status: 400 });
  }

  // createServiceClient 會帶上 NEXT_PUBLIC_DB_SCHEMA，跟待審頁的瀏覽器 client 讀同一個 schema
  const db = await createServiceClient();

  const { data: q, error } = await db.from("pending_quotes").select("*").eq("id", id).single();
  if (error || !q) return NextResponse.json({ error: "找不到這筆報價" }, { status: 404 });
  if (q.status !== "pending") {
    return NextResponse.json({ error: `這筆已處理過（${q.status}）` }, { status: 409 });
  }

  const now = new Date().toISOString();
  const reviewer = auth.username;

  if (action === "approve") {
    const total = hasOverride ? Math.round(final_price) : Number(q.total_price);
    // NOTE: 改過總價時 unit × 人數不一定等於 total（例如 3 人改成 10,000 → 每人 3,333）。
    //       維持現行行為，未來若要改成「編輯每人單價」再一起調整訊息。
    const unit = q.guest_count > 0 ? Math.round(total / q.guest_count) : Number(q.unit_price || 0);
    const priceLine = `每人 ${money(unit, q.currency)}，共 ${money(total, q.currency)}`;
    const dateLine = q.tour_date ? `・${q.tour_date}` : "";
    const msg = `幫你把費用算好囉！🌊\n\n「${q.activity_label}」${dateLine}・${q.guest_count} 人\n${priceLine}\n\n想預約或有其他問題都可以直接跟我說喔～`;

    // 先「搶單」再推播：帶上 .eq("status","pending") 讓兩個客服（或 LINE 群組按鈕）同時處理時只有一邊成功
    const { data: claimed } = await db
      .from("pending_quotes")
      .update({
        status: "sent",
        final_price: total,
        customer_message: msg,
        reviewed_by: reviewer,
        reviewed_at: now,
      })
      .eq("id", id)
      .eq("status", "pending")
      .select("id");
    if (!claimed || claimed.length === 0) {
      return NextResponse.json({ error: "這筆已被其他人處理" }, { status: 409 });
    }

    try {
      await pushLine(db, msg, q.line_user_id);
    } catch (e) {
      // 推播失敗就退回待審，不要留下「狀態已送出但客人沒收到」的孤兒
      await db
        .from("pending_quotes")
        .update({ status: "pending", final_price: null, customer_message: null, reviewed_by: null, reviewed_at: null })
        .eq("id", id);
      return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    }

    await db
      .from("messages")
      .insert({ line_user_id: q.line_user_id, role: "assistant", content: msg, tokens: 0 });

    return NextResponse.json({ success: true });
  }

  // reject → 通知客人並轉真人
  const notice = "不好意思～這部分我幫你轉給真人客服再確認一下，稍等他們會盡快回覆你 🙏";

  const { data: claimed } = await db
    .from("pending_quotes")
    .update({ status: "rejected", reviewed_by: reviewer, reviewed_at: now })
    .eq("id", id)
    .eq("status", "pending")
    .select("id");
  if (!claimed || claimed.length === 0) {
    return NextResponse.json({ error: "這筆已被其他人處理" }, { status: 409 });
  }

  // 轉真人模式（與 lib/supabase switchToHuman 一致）
  await db
    .from("user_status")
    .upsert({ line_user_id: q.line_user_id, status: "human", switched_at: now });

  try {
    await pushLine(db, notice, q.line_user_id);
  } catch (e) {
    // 已經轉真人了，通知沒送到不回滾（真人接手仍然成立），只回報錯誤讓客服知道要手動說一聲
    return NextResponse.json(
      { error: `已駁回並轉真人，但通知客人失敗：${(e as Error).message}` },
      { status: 500 }
    );
  }

  await db
    .from("messages")
    .insert({ line_user_id: q.line_user_id, role: "assistant", content: notice, tokens: 0 });

  return NextResponse.json({ success: true });
}
