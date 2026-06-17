import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_IDLE_SECONDS } from "@/lib/session";
import { canAccessPath, isRole } from "@/lib/permissions";

export async function updateSession(request: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // Dev preview mode: skip auth when Supabase is not configured or no ERP
  if (!supabaseUrl || supabaseUrl.includes("placeholder") || !process.env.ACU_BASE_URL) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl, supabaseKey!, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        supabaseResponse = NextResponse.next({ request });
        // Supabase refresh 預設 maxAge 是 refresh_token 壽命 (~30 天), 太久 → cap 到 3h
        // 用 Math.min 不是強制覆寫: 如果 Supabase 在刪 cookie (maxAge 0/負), 要保留刪除意圖
        // 連續活動 → 每次 refresh 重設成 3h, 永不過期; 閒置 3h+ → 自動失效
        cookiesToSet.forEach(({ name, value, options }) => {
          const capped = {
            ...options,
            maxAge:
              options?.maxAge != null
                ? Math.min(options.maxAge, SESSION_IDLE_SECONDS)
                : SESSION_IDLE_SECONDS,
          };
          supabaseResponse.cookies.set(name, value, capped);
        });
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // If no session and not on a public page (login / register 公開報名表), redirect to login
  const isPublic =
    request.nextUrl.pathname.startsWith("/login") ||
    request.nextUrl.pathname.startsWith("/register") ||
    request.nextUrl.pathname.startsWith("/health-consent"); // 公開下載的健康同意書
  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  // If has session and on login page, redirect to home
  if (user && request.nextUrl.pathname.startsWith("/login")) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  // Role-based route guard (用 JWT user_metadata.role, login 時會 sync)
  // 不擋 login / 不擋未登入 (上面已經處理掉)
  if (user) {
    const role = user.user_metadata?.role;
    const safeRole = isRole(role) ? role : null;
    if (!canAccessPath(safeRole, request.nextUrl.pathname)) {
      // 沒權限就導回首頁 (首頁所有角色都進得去)
      const url = request.nextUrl.clone();
      url.pathname = "/";
      url.searchParams.set("forbidden", "1");
      return NextResponse.redirect(url);
    }
  }

  return supabaseResponse;
}
