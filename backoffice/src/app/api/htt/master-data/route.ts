// 給前端對話框用: 一次撈 HTT 的 routes + locked_dates
// 用當前登入者的 HTT token (沒設定 HTT 帳號就 400)

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  getValidToken,
  getRoutes,
  getLockedDates,
  HttCredentialsMissingError,
  HttApiError,
} from "@/lib/htt";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: bo } = await supabase
    .from("backoffice_users")
    .select("id")
    .eq("auth_user_id", user.id)
    .single();
  if (!bo) return NextResponse.json({ error: "user not found" }, { status: 401 });

  try {
    const token = await getValidToken(bo.id);
    const [routes, locked_dates] = await Promise.all([
      getRoutes(token),
      getLockedDates(token),
    ]);
    return NextResponse.json({ routes, locked_dates });
  } catch (e) {
    if (e instanceof HttCredentialsMissingError) {
      return NextResponse.json(
        { error: "你還沒設定 HTT 帳號, 請去 Users 頁面填" },
        { status: 400 }
      );
    }
    if (e instanceof HttApiError) {
      return NextResponse.json({ error: e.message }, { status: 502 });
    }
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "unknown" },
      { status: 500 }
    );
  }
}
