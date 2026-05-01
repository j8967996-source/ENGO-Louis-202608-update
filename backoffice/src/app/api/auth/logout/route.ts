import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { ACU_SESSION_COOKIE } from "@/lib/session";

export async function POST(request: NextRequest) {
  // 1. 拿 acu-session cookie 去 Acumatica /logout 把 ERP session 清乾淨
  //    (login 時已經拋棄了 immediate logout, ERP session 一直活到這裡才清)
  const acuSessionCookie = request.cookies.get(ACU_SESSION_COOKIE)?.value;
  const acuBaseUrl = process.env.ACU_BASE_URL;
  if (acuSessionCookie && acuBaseUrl) {
    try {
      await fetch(`${acuBaseUrl}/entity/auth/logout`, {
        method: "POST",
        headers: { Cookie: acuSessionCookie },
      });
    } catch {
      // 失敗沒差: ERP 那邊 session 自己也會 timeout
    }
  }

  // 2. 結束 Supabase session
  const supabase = await createClient();
  await supabase.auth.signOut();

  // 3. 把所有 auth cookie 清掉 (Supabase 那組 + acu-session)
  const response = NextResponse.json({ ok: true });
  response.cookies.delete("sb-access-token");
  response.cookies.delete("sb-refresh-token");
  response.cookies.delete(ACU_SESSION_COOKIE);

  return response;
}
