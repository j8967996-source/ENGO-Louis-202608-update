import type { SupabaseClient } from "@supabase/supabase-js";

export interface NotificationPayload {
  type: string;
  title: string;
  message: string;
  booking_id?: string | null;
  hotel_reservation_id?: string | null;
  metadata?: Record<string, unknown>;
}

// 寫一筆通知給指定使用者
export async function createNotification(
  supabase: SupabaseClient<any, any, any, any, any>,
  userId: string,
  payload: NotificationPayload
) {
  return supabase.from("notifications").insert({
    user_id: userId,
    type: payload.type,
    title: payload.title,
    message: payload.message,
    booking_id: payload.booking_id ?? null,
    hotel_reservation_id: payload.hotel_reservation_id ?? null,
    metadata: payload.metadata ?? null,
  });
}

// 通知一個 booking 上所有「有後台帳號」的導遊
// 包含 booking_guides 直接綁的, 也包含 group_guides (如果這 booking 屬於某團)
export async function notifyBookingGuides(
  supabase: SupabaseClient<any, any, any, any, any>,
  bookingId: string,
  payload: NotificationPayload
) {
  const userIds = await collectGuideUserIdsForBooking(supabase, bookingId);
  if (userIds.length === 0) return;
  await insertManyForUsers(supabase, userIds, { ...payload, booking_id: bookingId });
}

// 通知一個 group 上所有「有後台帳號」的導遊
// 包含 group_guides + 該團底下每個 booking 的 booking_guides
export async function notifyGroupGuides(
  supabase: SupabaseClient<any, any, any, any, any>,
  groupId: string,
  payload: NotificationPayload
) {
  const userIds = new Set<string>();

  const { data: gg } = await supabase
    .from("group_guides")
    .select("guides(user_id)")
    .eq("group_id", groupId);
  for (const row of (gg as any[]) || []) {
    const uid = row.guides?.user_id;
    if (uid) userIds.add(uid);
  }

  const { data: bookings } = await supabase
    .from("bookings")
    .select("id")
    .eq("group_id", groupId);
  for (const b of bookings || []) {
    const ids = await collectGuideUserIdsForBooking(supabase, b.id);
    ids.forEach((id) => userIds.add(id));
  }

  if (userIds.size === 0) return;
  await insertManyForUsers(supabase, [...userIds], payload);
}

// 廣播給所有後台使用者
// 需要 service-role client (因為要查 auth.users)
// 注意: auth.admin.listUsers() 預設 perPage=50, 超過會漏, 所以一定要分頁拉完
export async function broadcastNotification(
  serviceClient: SupabaseClient<any, any, any, any, any>,
  payload: NotificationPayload
) {
  const userIds: string[] = [];
  const perPage = 1000;
  for (let page = 1; ; page++) {
    const { data, error } = await serviceClient.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const users = data?.users || [];
    for (const u of users) userIds.push(u.id);
    if (users.length < perPage) break;
  }
  if (userIds.length === 0) return;
  await insertManyForUsers(serviceClient, userIds, payload);
}

async function collectGuideUserIdsForBooking(
  supabase: SupabaseClient<any, any, any, any, any>,
  bookingId: string
): Promise<string[]> {
  const { data } = await supabase
    .from("booking_guides")
    .select("guides(user_id)")
    .eq("booking_id", bookingId);
  return ((data as any[]) || [])
    .map((row) => row.guides?.user_id)
    .filter((id: string | null): id is string => !!id);
}

async function insertManyForUsers(
  supabase: SupabaseClient<any, any, any, any, any>,
  userIds: string[],
  payload: NotificationPayload
) {
  const rows = userIds.map((userId) => ({
    user_id: userId,
    type: payload.type,
    title: payload.title,
    message: payload.message,
    booking_id: payload.booking_id ?? null,
    hotel_reservation_id: payload.hotel_reservation_id ?? null,
    metadata: payload.metadata ?? null,
  }));
  await supabase.from("notifications").insert(rows);
}
