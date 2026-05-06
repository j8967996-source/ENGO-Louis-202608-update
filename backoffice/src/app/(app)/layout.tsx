import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { SidebarProvider } from "@/components/sidebar-context";
import { MainContent } from "@/components/main-content";
import { Toaster } from "@/components/ui/sonner";
import { RoleProvider } from "@/components/role-provider";
import { isRole, type Role } from "@/lib/permissions";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const isDevPreview =
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder") ||
    !process.env.ACU_BASE_URL;

  let username = "Dev User";
  let role: Role | null = "admin"; // dev preview 預設給 admin, 才看得到全部選單

  if (!isDevPreview) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      redirect("/login");
    }

    username =
      user.user_metadata?.username || user.email?.split("@")[0] || "User";
    const rawRole = user.user_metadata?.role;
    role = isRole(rawRole) ? rawRole : null;
  }

  return (
    <RoleProvider role={role}>
      <SidebarProvider>
        <AppSidebar username={username} role={role} />
        <MainContent>{children}</MainContent>
        <Toaster />
      </SidebarProvider>
    </RoleProvider>
  );
}
