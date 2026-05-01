import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";

// 列出所有後台使用者 (用來在 Guides 編輯頁綁帳號)
// 回傳格式: [{ id, username, displayName }]
export async function GET() {
  const supabase = await createServiceClient();
  const { data } = await supabase.auth.admin.listUsers();
  const users = (data?.users || [])
    .filter((u) => u.user_metadata?.source === "acumatica")
    .map((u) => ({
      id: u.id,
      username: u.user_metadata?.username || u.email?.split("@")[0] || "",
      displayName: u.user_metadata?.display_name || u.user_metadata?.username || u.email || u.id,
    }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
  return NextResponse.json({ users });
}
