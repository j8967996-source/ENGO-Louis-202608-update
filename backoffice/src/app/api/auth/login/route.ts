import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { secondsUntilEndOfPhtDay } from "@/lib/session";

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

    // Extract Acumatica session cookies for logout
    const acuCookies = acuRes.headers.getSetCookie?.() || [];
    const acuSessionCookie = acuCookies.join("; ");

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

    // Step 4: Logout from Acumatica (we only needed to verify credentials)
    try {
      await fetch(`${acuBaseUrl}/entity/auth/logout`, {
        method: "POST",
        headers: { Cookie: acuSessionCookie },
      });
    } catch {
      // Non-critical
    }

    // Step 5: Set Supabase auth cookies (must match @supabase/ssr format)
    const projectRef = (process.env.NEXT_PUBLIC_SUPABASE_URL || "")
      .replace("https://", "")
      .split(".")[0];
    const cookieName = `sb-${projectRef}-auth-token`;

    // Cookie 活到當天 PHT 23:59:59 結束 (隔天才需要重登)
    // Supabase access_token 過期時 middleware 會用 refresh_token 自動延展
    const cookieMaxAge = secondsUntilEndOfPhtDay();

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

    return response;
  } catch (err) {
    console.error("Login error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
