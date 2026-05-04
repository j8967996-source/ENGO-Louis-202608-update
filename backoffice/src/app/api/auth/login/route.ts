import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { SESSION_IDLE_SECONDS, ACU_SESSION_COOKIE } from "@/lib/session";

export async function POST(request: NextRequest) {
  try {
    const { username, password } = await request.json();

    if (!username || !password) {
      return NextResponse.json(
        { error: "Username and password are required" },
        { status: 400 }
      );
    }

    const acuBaseUrl = process.env.ACU_BASE_URL;
    if (!acuBaseUrl) {
      return NextResponse.json(
        { error: "ERP not configured" },
        { status: 500 }
      );
    }

    const supabase = await createServiceClient();

    // Step 1: Check if user is authorized in backoffice_users
    const { data: boUser, error: boError } = await supabase
      .from("backoffice_users")
      .select("id, username, display_name, role, active")
      .ilike("username", username)
      .single();

    if (boError || !boUser) {
      console.error("backoffice_users lookup failed:", boError?.message, "username:", username);
      return NextResponse.json(
        { error: "You are not authorized to access this system" },
        { status: 403 }
      );
    }

    if (!boUser.active) {
      return NextResponse.json(
        { error: "Your account has been deactivated" },
        { status: 403 }
      );
    }

    // Step 2: Authenticate against Acumatica ERP
    const loginPayload: Record<string, string> = {
      name: username,
      password: password,
    };
    if (process.env.ACU_TENANT) {
      loginPayload.tenant = process.env.ACU_TENANT;
    }

    const acuRes = await fetch(`${acuBaseUrl}/entity/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(loginPayload),
    });

    if (!acuRes.ok) {
      return NextResponse.json(
        { error: "Invalid ERP credentials" },
        { status: 401 }
      );
    }

    // 保留 Acumatica session cookie, 之後過帳/查單據時 server-side 從 httpOnly cookie 撈出來用
    // (對齊 HHG-ERPEXT 的 acuSession pattern)
    const acuCookies = acuRes.headers.getSetCookie?.() || [];
    const acuSessionCookie = acuCookies.map((c) => c.split(";")[0]).join("; ");

    // Step 3: Create/sign-in Supabase Auth session
    const email = `${username.toLowerCase()}@erp.local`;
    let session;

    const { data: signInData, error: signInError } =
      await supabase.auth.signInWithPassword({ email, password });

    if (signInError) {
      // User might not exist in Supabase Auth — create
      const { error: signUpError } =
        await supabase.auth.admin.createUser({
          email,
          password: password,
          email_confirm: true,
          user_metadata: {
            username: boUser.username,
            display_name: boUser.display_name,
            role: boUser.role,
            source: "acumatica",
          },
        });

      if (signUpError) {
        // Already exists but password changed in ERP — sync password
        if (signUpError.message?.includes("already been registered")) {
          const { data: users } = await supabase.auth.admin.listUsers();
          const existing = users?.users?.find((u) => u.email === email);
          if (existing) {
            await supabase.auth.admin.updateUserById(existing.id, {
              password: password,
              user_metadata: {
                username: boUser.username,
                display_name: boUser.display_name,
                role: boUser.role,
                source: "acumatica",
              },
            });
            const { data: retryData, error: retryError } =
              await supabase.auth.signInWithPassword({ email, password });
            if (retryError) {
              return NextResponse.json(
                { error: "Authentication failed" },
                { status: 401 }
              );
            }
            session = retryData.session;
          }
        } else {
          return NextResponse.json(
            { error: "Failed to create user session" },
            { status: 500 }
          );
        }
      } else {
        const { data: newSignIn } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        session = newSignIn?.session;
      }
    } else {
      // Update metadata in case role changed
      const authUser = signInData.user;
      if (authUser && authUser.user_metadata?.role !== boUser.role) {
        await supabase.auth.admin.updateUserById(authUser.id, {
          user_metadata: {
            username: boUser.username,
            display_name: boUser.display_name,
            role: boUser.role,
            source: "acumatica",
          },
        });
      }
      session = signInData.session;
    }

    if (!session) {
      return NextResponse.json(
        { error: "Failed to establish session" },
        { status: 500 }
      );
    }

    // Phase A bridge: 確保 backoffice_users.auth_user_id 對應到 auth.users.id
    // 之後 audit trigger 用 auth.uid() 抓到的就是 auth.users.id, 可以 JOIN backoffice_users
    // (用 createClient (supabase service) 是因為 backoffice_users 的 RLS 預設 deny anon)
    if (boUser && session.user?.id) {
      // 只有第一次或對不上時才寫, 避免每次 login 都 update
      const { data: current } = await supabase
        .from("backoffice_users")
        .select("auth_user_id")
        .eq("id", boUser.id)
        .single();
      if (!current?.auth_user_id || current.auth_user_id !== session.user.id) {
        await supabase
          .from("backoffice_users")
          .update({ auth_user_id: session.user.id })
          .eq("id", boUser.id);
      }
    }

    // (移除舊版「立即 logout Acumatica」邏輯: 浪費 0.5-2s RTT, 而且把之後要打 ERP 用的 session 直接砸掉)
    // Acumatica session cookie 改寫進下面的 acu-session httpOnly cookie 保留, /api/auth/logout 才會清掉

    // Step 4: Set Supabase auth cookies (must match @supabase/ssr format)
    const projectRef = (process.env.NEXT_PUBLIC_SUPABASE_URL || "")
      .replace("https://", "")
      .split(".")[0];
    const cookieName = `sb-${projectRef}-auth-token`;

    // 閒置 3h rolling: middleware 每次 token refresh 會把 cookie maxAge 重設成 SESSION_IDLE_SECONDS,
    // 連續活動 → 永不過期; 閒置 3h+ → 自動失效
    const cookieMaxAge = SESSION_IDLE_SECONDS;

    // Supabase SSR stores the session as a JSON-encoded cookie
    // For large tokens it chunks them: sb-xxx-auth-token.0, sb-xxx-auth-token.1, etc.
    const cookieValue = JSON.stringify({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_at: Math.floor(Date.now() / 1000) + session.expires_in,
      expires_in: session.expires_in,
      token_type: "bearer",
      type: "access",
      user: session.user,
    });

    const response = NextResponse.json({
      ok: true,
      user: {
        username: boUser.username,
        display_name: boUser.display_name,
        role: boUser.role,
      },
    });

    // Chunk the cookie if needed (browsers have ~4096 byte limit per cookie)
    const chunkSize = 3500;
    if (cookieValue.length <= chunkSize) {
      response.cookies.set(cookieName, cookieValue, {
        httpOnly: false,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: cookieMaxAge,
        path: "/",
      });
    } else {
      const chunks = [];
      for (let i = 0; i < cookieValue.length; i += chunkSize) {
        chunks.push(cookieValue.slice(i, i + chunkSize));
      }
      chunks.forEach((chunk, i) => {
        response.cookies.set(`${cookieName}.${i}`, chunk, {
          httpOnly: false,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          maxAge: cookieMaxAge,
          path: "/",
        });
      });
    }

    // Step 5: 把 Acumatica session cookie 存到 httpOnly cookie
    // - httpOnly: 前端 JS 讀不到, XSS 偷不走 ERP session
    // - sameSite: strict: CSRF 防護 (登入 cookie 是 lax 因為要支援 OAuth callback, 但 ERP session 不需要跨站, 用 strict 更嚴)
    // - 之後在 /api/erp/* server-side route 用 req.cookies.get(ACU_SESSION_COOKIE) 撈出來打 Acumatica
    if (acuSessionCookie) {
      response.cookies.set(ACU_SESSION_COOKIE, acuSessionCookie, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        maxAge: cookieMaxAge,
        path: "/",
      });
    }

    return response;
  } catch (err) {
    console.error("Login error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
