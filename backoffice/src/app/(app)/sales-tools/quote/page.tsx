import { createClient } from "@/lib/supabase/server";
import { isRole, type Role } from "@/lib/permissions";
import { QuoteTabs } from "./quote-tabs";

export default async function QuotePage() {
  const isDevPreview =
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder") ||
    !process.env.ACU_BASE_URL;

  let role: Role | null = "admin"; // dev preview 預設 admin

  if (!isDevPreview) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    const rawRole = user?.user_metadata?.role;
    role = isRole(rawRole) ? rawRole : null;
  }

  return <QuoteTabs admin={role === "admin"} />;
}
