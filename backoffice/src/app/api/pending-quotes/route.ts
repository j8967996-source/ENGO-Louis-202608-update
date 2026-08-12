import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const money = (n: number) => `NT$${Number(n || 0).toLocaleString("en-US")}`;

// 送 LINE 文字訊息給某位客人（token 從 ai_config 撈，與 api/quote/send 同一套）
async function pushLine(text: string, to: string) {
  const { data: config } = await supabase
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
  const { id, action, final_price, reviewer } = await req.json();
  if (!id || (action !== "approve" && action !== "reject")) {
    return NextResponse.json({ error: "缺少 id 或 action 不正確" }, { status: 400 });
  }

  const { data: q, error } = await supabase
    .from("pending_quotes")
    .select("*")
    .eq("id", id)
    .single();
  if (error || !q) return NextResponse.json({ error: "找不到這筆報價" }, { status: 404 });
  if (q.status !== "pending") {
    return NextResponse.json({ error: `這筆已處理過（${q.status}）` }, { status: 409 });
  }

  const now = new Date().toISOString();

  if (action === "approve") {
    // 改過金額就用改後的，否則用 AI 原始總價
    const total =
      Number.isFinite(final_price) && final_price > 0 ? Math.round(final_price) : q.total_price;
    const unit = q.guest_count > 0 ? Math.round(total / q.guest_count) : q.unit_price;
    const msg = `幫你把費用算好囉！🌊\n\n「${q.activity_label}」・${q.guest_count} 人\n每人 ${money(unit)}，共 ${money(total)}\n\n想預約或有其他問題都可以直接跟我說喔～`;

    try {
      await pushLine(msg, q.line_user_id);
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    }

    await supabase
      .from("pending_quotes")
      .update({
        status: "sent",
        final_price: total,
        customer_message: msg,
        reviewed_by: reviewer || "backoffice",
        reviewed_at: now,
      })
      .eq("id", id);
    await supabase
      .from("messages")
      .insert({ line_user_id: q.line_user_id, role: "assistant", content: msg, tokens: 0 });

    return NextResponse.json({ success: true });
  }

  // reject → 通知客人並轉真人
  const notice = "不好意思～這部分我幫你轉給真人客服再確認一下，稍等他們會盡快回覆你 🙏";
  try {
    await pushLine(notice, q.line_user_id);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }

  await supabase
    .from("pending_quotes")
    .update({ status: "rejected", reviewed_by: reviewer || "backoffice", reviewed_at: now })
    .eq("id", id);
  // 轉真人模式（與 lib/supabase switchToHuman 一致）
  await supabase
    .from("user_status")
    .upsert({ line_user_id: q.line_user_id, status: "human", switched_at: now });
  await supabase
    .from("messages")
    .insert({ line_user_id: q.line_user_id, role: "assistant", content: notice, tokens: 0 });

  return NextResponse.json({ success: true });
}
