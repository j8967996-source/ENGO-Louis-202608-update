import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { broadcastNotification } from "@/lib/notifications";

// 簡易 in-memory rate limit: 每 user 每分鐘最多 10 次廣播
// 注意: serverless cold start 會清零, 但對「防誤觸 / 防腳本暴打」夠用
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60_000;
const recentCalls = new Map<string, number[]>();
function hitRateLimit(userId: string): boolean {
  const now = Date.now();
  const arr = (recentCalls.get(userId) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (arr.length >= RATE_LIMIT_MAX) {
    recentCalls.set(userId, arr);
    return true;
  }
  arr.push(now);
  recentCalls.set(userId, arr);
  return false;
}

// 從前端寫廣播通知 (例如「新訂單建立」要通知全部後台)
// 因為要查 auth.users 取得所有 user_id, 所以要走 server-side service client
export async function POST(request: NextRequest) {
  // 1. 必須是登入使用者才能呼叫 (防止公開 endpoint 被亂打)
  const userClient = await createClient();
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // 2. Rate limit 防雙擊 / 腳本暴打
  if (hitRateLimit(user.id)) {
    return NextResponse.json({ error: "rate limit exceeded" }, { status: 429 });
  }

  let body: {
    type?: string;
    title?: string;
    message?: string;
    booking_id?: string | null;
    metadata?: Record<string, unknown>;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!body.type || !body.title || !body.message) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }

  const supabase = await createServiceClient();
  await broadcastNotification(supabase, {
    type: body.type,
    title: body.title,
    message: body.message,
    booking_id: body.booking_id ?? null,
    metadata: body.metadata,
  });

  return NextResponse.json({ ok: true });
}
