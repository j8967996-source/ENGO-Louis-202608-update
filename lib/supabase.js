const { createClient } = require("@supabase/supabase-js");

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

// 每人每月 token 上限（之後可調整）
const MONTHLY_TOKEN_LIMIT = 500000;

/**
 * 取得用戶狀態（ai 或 human）
 * 如果用戶不存在，預設為 ai
 */
async function getUserStatus(lineUserId) {
  const { data } = await supabase
    .from("user_status")
    .select("status, tokens_used, tokens_reset_at")
    .eq("line_user_id", lineUserId)
    .single();

  if (!data) return { status: "ai", tokensUsed: 0 };

  // 檢查是否需要每月重置
  const resetAt = new Date(data.tokens_reset_at);
  const now = new Date();
  if (now.getMonth() !== resetAt.getMonth() || now.getFullYear() !== resetAt.getFullYear()) {
    // 新的月份，重置 token
    await supabase.from("user_status").update({
      tokens_used: 0,
      tokens_reset_at: now.toISOString(),
    }).eq("line_user_id", lineUserId);

    return { status: data.status, tokensUsed: 0 };
  }

  return { status: data.status, tokensUsed: data.tokens_used };
}

/**
 * 檢查用戶是否超過 token 額度
 */
function isOverLimit(tokensUsed) {
  return tokensUsed >= MONTHLY_TOKEN_LIMIT;
}

/**
 * 累加用戶的 token 使用量
 */
async function addTokenUsage(lineUserId, tokens) {
  // upsert: 如果用戶不存在就建立，存在就累加
  const { data: existing } = await supabase
    .from("user_status")
    .select("tokens_used")
    .eq("line_user_id", lineUserId)
    .single();

  if (existing) {
    await supabase
      .from("user_status")
      .update({ tokens_used: existing.tokens_used + tokens })
      .eq("line_user_id", lineUserId);
  } else {
    await supabase.from("user_status").insert({
      line_user_id: lineUserId,
      tokens_used: tokens,
      tokens_reset_at: new Date().toISOString(),
    });
  }
}

/**
 * 切換用戶狀態為真人客服
 */
async function switchToHuman(lineUserId) {
  await supabase.from("user_status").upsert({
    line_user_id: lineUserId,
    status: "human",
    switched_at: new Date().toISOString(),
  });
}

/**
 * 切換用戶狀態回 AI（並重置 token）
 */
async function switchToAI(lineUserId) {
  await supabase.from("user_status").upsert({
    line_user_id: lineUserId,
    status: "ai",
    switched_at: new Date().toISOString(),
  });
}

/**
 * 儲存訊息到對話紀錄
 */
async function saveMessage(lineUserId, role, content, tokens = 0) {
  await supabase.from("messages").insert({
    line_user_id: lineUserId,
    role,
    content,
    tokens,
  });
}

/**
 * 取得最近的對話紀錄（給 AI 做上下文）
 */
async function getRecentMessages(lineUserId, limit = 20) {
  const { data } = await supabase
    .from("messages")
    .select("role, content")
    .eq("line_user_id", lineUserId)
    .order("created_at", { ascending: false })
    .limit(limit);

  return (data || []).reverse();
}

/**
 * 取得客人的備註（客服人員留的筆記，給 AI 做參考）
 */
async function getCustomerNotes(lineUserId) {
  const { data } = await supabase
    .from("customer_notes")
    .select("content, created_by, created_at")
    .eq("line_user_id", lineUserId)
    .order("created_at", { ascending: false })
    .limit(10);

  return data || [];
}

/**
 * 取得客人長期偏好（AI 自動維護）
 * 沒記錄回傳空字串
 */
async function getCustomerProfile(lineUserId) {
  const { data } = await supabase
    .from("customer_profiles")
    .select("preferences")
    .eq("line_user_id", lineUserId)
    .single();
  return data?.preferences || "";
}

/**
 * 整份覆蓋客人偏好（AI 透過 tool call 寫入）
 */
async function upsertCustomerProfile(lineUserId, preferences) {
  await supabase.from("customer_profiles").upsert({
    line_user_id: lineUserId,
    preferences,
    updated_at: new Date().toISOString(),
  });
}

/**
 * 儲存 FAQ 候選（AI 答不出來、或客人轉真人時收集）
 * 24 小時內同人同題同 trigger 不重複寫入
 */
async function saveKbCandidate({ rawQuestion, triggerType, lineUserId, context }) {
  if (!rawQuestion || !triggerType) return;

  // 去重檢查
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: existing } = await supabase
    .from("kb_candidates")
    .select("id")
    .eq("line_user_id", lineUserId || "")
    .eq("raw_question", rawQuestion)
    .eq("trigger_type", triggerType)
    .gte("created_at", dayAgo)
    .limit(1);

  if (existing && existing.length > 0) return;

  await supabase.from("kb_candidates").insert({
    raw_question: rawQuestion,
    trigger_type: triggerType,
    line_user_id: lineUserId || null,
    context: context || null,
  });
}

module.exports = {
  supabase,
  MONTHLY_TOKEN_LIMIT,
  getUserStatus,
  isOverLimit,
  addTokenUsage,
  switchToHuman,
  switchToAI,
  saveMessage,
  getRecentMessages,
  getCustomerNotes,
  saveKbCandidate,
  getCustomerProfile,
  upsertCustomerProfile,
};
