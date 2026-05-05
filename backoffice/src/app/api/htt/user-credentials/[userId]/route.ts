// 設定/移除某個 backoffice_user 的 HTT 帳號 (密碼加密寫入)
//
// 權限規則: admin 可以改任何人; 一般 user 只能改自己.
// 用 service client 寫入是為了繞過 backoffice_users 的 RLS,
// 但 app code 在寫入前會先做權限檢查.

import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { encrypt } from "@/lib/htt-crypto";

// 拿當前登入者的 backoffice_users row (id + role), 順便當權限檢查的 source of truth
async function getCurrentUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase
    .from("backoffice_users")
    .select("id, role")
    .eq("auth_user_id", user.id)
    .single();
  return data; // { id, role } | null
}

// admin 可改任何人, 一般 user 只能改自己
function canModify(currentUserId: string, currentRole: string, targetUserId: string) {
  return currentRole === "admin" || currentUserId === targetUserId;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  const { userId: targetUserId } = await params;
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canModify(me.id, me.role, targetUserId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json();
  const { htt_email, htt_password } = body as { htt_email?: string; htt_password?: string };

  // 部分更新: 兩個欄位至少給一個
  if (htt_email === undefined && htt_password === undefined) {
    return NextResponse.json({ error: "htt_email 或 htt_password 至少要給一個" }, { status: 400 });
  }

  const update: Record<string, string | null> = {};
  if (htt_email !== undefined) {
    if (htt_email !== null && (typeof htt_email !== "string" || htt_email.length > 320)) {
      return NextResponse.json({ error: "htt_email 格式不合法" }, { status: 400 });
    }
    update.htt_email = htt_email || null;
  }
  if (htt_password !== undefined && htt_password !== "") {
    // 密碼長度 cap — 避免拿超大字串去 encrypt 消耗 server CPU/記憶體
    if (typeof htt_password !== "string" || htt_password.length > 256) {
      return NextResponse.json({ error: "htt_password 長度不合法 (最多 256 字元)" }, { status: 400 });
    }
    try {
      update.htt_password_encrypted = encrypt(htt_password);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "encrypt failed";
      return NextResponse.json({ error: msg }, { status: 500 });
    }
    // 重設密碼時清掉舊 token, 避免下次推 HTT 還在用過期的
    update.htt_cached_token = null;
    update.htt_token_expires_at = null;
  }

  const svc = await createServiceClient();
  const { error } = await svc
    .from("backoffice_users")
    .update(update)
    .eq("id", targetUserId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  const { userId: targetUserId } = await params;
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canModify(me.id, me.role, targetUserId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const svc = await createServiceClient();
  const { error } = await svc
    .from("backoffice_users")
    .update({
      htt_email: null,
      htt_password_encrypted: null,
      htt_cached_token: null,
      htt_token_expires_at: null,
    })
    .eq("id", targetUserId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
