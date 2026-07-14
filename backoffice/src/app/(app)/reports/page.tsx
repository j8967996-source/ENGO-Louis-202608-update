import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { ReportBuilder } from "./report-builder";

// 報表產生器 — 只給 admin 看
export default async function ReportsPage() {
  const isDevPreview =
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder") ||
    !process.env.ACU_BASE_URL;

  if (!isDevPreview) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/login");
    if (user.user_metadata?.role !== "admin") redirect("/"); // 非 admin 踢回首頁
  }

  return <ReportBuilder />;
}
