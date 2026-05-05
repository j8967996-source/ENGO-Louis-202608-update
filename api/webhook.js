const { messagingApi, validateSignature } = require("@line/bot-sdk");
const { getAIReply } = require("../lib/ai-service");
const {
  supabase,
  getUserStatus,
  isOverLimit,
  switchToHuman,
  switchToAI,
  saveMessage,
} = require("../lib/supabase");

// ============================================
// LINE Config: 從 DB 讀取，帶快取
// ============================================
let cachedLineConfig = null;
let lineConfigTime = 0;
const LINE_CACHE_TTL = 60 * 1000; // 1 minute

async function getLineConfig() {
  const now = Date.now();
  if (cachedLineConfig && now - lineConfigTime < LINE_CACHE_TTL) {
    return cachedLineConfig;
  }

  const { data } = await supabase
    .from("ai_config")
    .select("line_channel_access_token, line_channel_secret")
    .limit(1)
    .single();

  if (data && data.line_channel_access_token && data.line_channel_secret) {
    cachedLineConfig = {
      channelAccessToken: data.line_channel_access_token,
      channelSecret: data.line_channel_secret,
    };
  } else {
    // Fallback to env vars
    cachedLineConfig = {
      channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN || "",
      channelSecret: process.env.LINE_CHANNEL_SECRET || "",
    };
  }

  lineConfigTime = now;
  return cachedLineConfig;
}

// ============================================
// 關鍵字設定：從 DB ai_config 讀取（帶快取）
// ============================================

// 預設值（DB 還沒跑 migration 時的 fallback）
const DEFAULT_HUMAN_KEYWORDS = ["真人客服", "轉接客服", "轉客服", "找客服", "我要客服", "人工客服", "找真人", "轉真人", "我要真人", "人呢", "有人嗎", "有人在嗎", "我要預約", "我要報價"];
const DEFAULT_AI_RESUME_KEYWORDS = ["小編下班", "小編告退", "交給AI", "交給ai", "/ai"];

let cachedKeywords = null;
let keywordsTime = 0;
const KEYWORDS_CACHE_TTL = 60 * 1000; // 1 minute

async function getKeywords() {
  const now = Date.now();
  if (cachedKeywords && now - keywordsTime < KEYWORDS_CACHE_TTL) {
    return cachedKeywords;
  }

  const { data } = await supabase
    .from("ai_config")
    .select("human_keywords, ai_resume_keywords, notify_group_id")
    .limit(1)
    .single();

  cachedKeywords = {
    humanKeywords: (data?.human_keywords && data.human_keywords.length > 0) ? data.human_keywords : DEFAULT_HUMAN_KEYWORDS,
    aiResumeKeywords: (data?.ai_resume_keywords && data.ai_resume_keywords.length > 0) ? data.ai_resume_keywords : DEFAULT_AI_RESUME_KEYWORDS,
    notifyGroupId: data?.notify_group_id || null,
  };
  keywordsTime = now;

  return cachedKeywords;
}

// ============================================
// 客服群組通知
// ============================================

/**
 * 推播通知到客服群組
 */
async function notifyStaffGroup(client, groupId, customerName, triggerMessage) {
  try {
    await client.pushMessage({
      to: groupId,
      messages: [
        {
          type: "text",
          text: `🔔 客人「${customerName}」需要真人客服！\n💬 「${triggerMessage}」\n\n請到 LINE OA 後台回覆。`,
        },
      ],
    });
    console.log(`[Notify] Sent notification to group ${groupId}`);
  } catch (err) {
    console.error("[Notify] Failed to send group notification:", err.message);
  }
}

/**
 * 取得客人的 LINE 顯示名稱
 */
async function getDisplayName(client, userId) {
  try {
    const profile = await client.getProfile(userId);
    return profile.displayName;
  } catch {
    return "未知客人";
  }
}

/**
 * 處理群組指令（例如 /setnotify）
 */
async function handleGroupEvent(event, client) {
  if (event.type !== "message" || event.message.type !== "text") return null;

  const msg = event.message.text.trim();
  const groupId = event.source.groupId;

  if (msg === "/setnotify" && groupId) {
    // 把這個群組設為通知目標
    await supabase
      .from("ai_config")
      .update({ notify_group_id: groupId, updated_at: new Date().toISOString() })
      .not("id", "is", null); // update all rows (should be single row)

    // 清除快取
    cachedKeywords = null;

    return client.replyMessage({
      replyToken: event.replyToken,
      messages: [
        {
          type: "text",
          text: "✅ 已設定此群組為客服通知群組！\n之後客人觸發轉真人客服時，會在這裡收到通知。",
        },
      ],
    });
  }

  return null;
}

/**
 * 處理單一 LINE event（1對1聊天）
 */
async function handleEvent(event, client) {
  // 群組訊息走另一個 handler
  if (event.source.type === "group" || event.source.type === "room") {
    return handleGroupEvent(event, client);
  }

  if (event.type !== "message" || event.message.type !== "text") {
    return null;
  }

  const userMessage = event.message.text.trim();
  const userId = event.source.userId;

  console.log(`[${userId}] 收到: ${userMessage}`);

  const [{ status, tokensUsed }, { humanKeywords, aiResumeKeywords }] = await Promise.all([
    getUserStatus(userId),
    getKeywords(),
  ]);

  // 確保 user_status row 存在 + 更新 LINE 顯示名稱
  const displayName = await getDisplayName(client, userId);
  if (displayName && displayName !== "未知客人") {
    await supabase.from("user_status").upsert({
      line_user_id: userId,
      display_name: displayName,
    }, { onConflict: "line_user_id" });
  }

  // --- 真人客服模式 ---
  if (status === "human") {
    // 客服人員說了切回 AI 的關鍵字
    if (aiResumeKeywords.some((kw) => userMessage.includes(kw))) {
      await switchToAI(userId);
      return client.replyMessage({
        replyToken: event.replyToken,
        messages: [
          {
            type: "text",
            text: "已切換回 AI 小助手模式 🤖 有任何問題都可以問我喔！",
          },
        ],
      });
    }

    // 真人模式下，AI 不回覆，儲存訊息供真人客服參考
    await saveMessage(userId, "user", userMessage);
    return null;
  }

  // --- AI 模式 ---

  // 檢查是否要轉真人客服
  if (humanKeywords.some((kw) => userMessage.includes(kw))) {
    await switchToHuman(userId);
    await saveMessage(userId, "user", userMessage);

    // 推播通知到客服群組
    const { notifyGroupId } = await getKeywords();
    if (notifyGroupId) {
      const name = await getDisplayName(client, userId);
      notifyStaffGroup(client, notifyGroupId, name, userMessage);
    }

    return client.replyMessage({
      replyToken: event.replyToken,
      messages: [
        {
          type: "text",
          text: "好的！收到您的需求～ ✨ 請稍候，我們的客服人員會盡快回覆您！",
        },
      ],
    });
  }

  // 檢查 token 額度
  if (isOverLimit(tokensUsed)) {
    await switchToHuman(userId);
    await saveMessage(userId, "user", userMessage);

    // 推播通知到客服群組
    const { notifyGroupId } = await getKeywords();
    if (notifyGroupId) {
      const name = await getDisplayName(client, userId);
      notifyStaffGroup(client, notifyGroupId, name, "（AI 額度用完，自動轉真人）");
    }

    return client.replyMessage({
      replyToken: event.replyToken,
      messages: [
        {
          type: "text",
          text: "感謝您的耐心詢問 ✨ 為了提供您更好的服務品質，接下來將由真人客服為您服務，請稍候！",
        },
      ],
    });
  }

  // AI 回覆
  try {
    const { reply, skip } = await getAIReply(userId, userMessage);
    // AI 回傳 __SKIP__ 時，完全不傳訊息給客人
    if (skip) return;
    return client.replyMessage({
      replyToken: event.replyToken,
      messages: [{ type: "text", text: reply }],
    });
  } catch (err) {
    console.error("AI 回覆失敗:", err);
    return client.replyMessage({
      replyToken: event.replyToken,
      messages: [
        {
          type: "text",
          text: "抱歉，系統暫時忙碌中 😅 請稍後再試，或輸入「真人客服」由專人為您服務！",
        },
      ],
    });
  }
}

/**
 * Vercel Serverless Function handler
 */
/**
 * 從 request 讀取 raw body（bodyParser 關掉後需要手動讀）
 */
function getRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function handler(req, res) {
  if (req.method === "GET") {
    return res
      .status(200)
      .json({ status: "ok", message: "深深小助手 LINE Bot is running" });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // 讀取 raw body（確保 signature 驗證用的是原始字串）
  const rawBody = await getRawBody(req);

  // 從 DB 讀取 LINE config
  const config = await getLineConfig();

  const signature = req.headers["x-line-signature"];

  if (!validateSignature(rawBody, config.channelSecret, signature)) {
    console.error("Invalid signature");
    return res.status(401).json({ error: "Invalid signature" });
  }

  const parsed = JSON.parse(rawBody);

  // 每次 request 建立 client（config 可能隨時更新）
  const client = new messagingApi.MessagingApiClient({
    channelAccessToken: config.channelAccessToken,
  });

  try {
    const events = parsed.events || [];
    await Promise.all(events.map((event) => handleEvent(event, client)));
    return res.status(200).json({ success: true });
  } catch (err) {
    console.error("Webhook error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
}

// 關掉 Vercel 的自動 body parsing，用 raw body 確保 signature 驗證正確
module.exports = handler;
module.exports.config = {
  api: {
    bodyParser: false,
  },
};
