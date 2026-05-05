// 測試指定 user 的 HTT 帳號能不能登入 (順便驗證金鑰能解密、密碼是對的)
//
// 權限: admin 或本人 (跟 user-credentials 一樣)
// 動作: 強制重新登入 (不用快取), 並把新拿到的 token 寫進快取.

import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { decrypt } from "@/lib/htt-crypto";
import { HTT_BASE_URL, HTT_API_KEY } from "@/lib/htt";

async function getCurrentUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase
    .from("backoffice_users")
    .select("id, role")
    .eq("auth_user_id", user.id)
    .single();
  return data;
}

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  const { userId: targetUserId } = await params;
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (me.role !== "admin" && me.id !== targetUserId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const svc = await createServiceClient();
  const { data: user } = await svc
    .from("backoffice_users")
    .select("htt_email, htt_password_encrypted")
    .eq("id", targetUserId)
    .single();

  if (!user?.htt_email || !user?.htt_password_encrypted) {
    return NextResponse.json(
      { success: false, error: "該 user 還沒設定 HTT 帳號" },
      { status: 400 }
    );
  }

  // 解密密碼 (金鑰錯會在這裡丟 error)
  let password: string;
  try {
    password = decrypt(user.htt_password_encrypted);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "decrypt failed";
    return NextResponse.json(
      { success: false, error: `密碼解密失敗 (金鑰錯誤?): ${msg}` },
      { status: 500 }
    );
  }

  // 直接打 HTT auth (不用 lib/htt 的 cached path, 因為要驗的是「現在這組帳密能不能登」)
  const res = await fetch(`${HTT_BASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: HTT_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email: user.htt_email, password }),
  });
  const body = await res.json().catch(() => ({}));

  if (!res.ok || !body.access_token) {
    const msg = body.error_description || body.msg || `HTTP ${res.status}`;
    return NextResponse.json(
      { success: false, error: `HTT 登入失敗: ${msg}` },
      { status: 200 } // 回 200 讓前端拿 success=false 處理 (不是系統錯誤)
    );
  }

  // 順便寫進快取, 避免下次重打
  const expiresAt = new Date(Date.now() + (body.expires_in ?? 3600) * 1000).toISOString();
  await svc
    .from("backoffice_users")
    .update({
      htt_cached_token: body.access_token,
      htt_token_expires_at: expiresAt,
    })
    .eq("id", targetUserId);

  return NextResponse.json({
    success: true,
    htt_email: user.htt_email,
    expires_at: expiresAt,
  });
}
