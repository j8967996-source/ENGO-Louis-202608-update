const { messagingApi, validateSignature } = require("@line/bot-sdk");
const { getAIReply, getAIReplyForImage } = require("../lib/ai-service");
const {
  supabase,
  getUserStatus,
  isOverLimit,
  switchToHuman,
  switchToAI,
  saveMessage,
  getRecentMessages,
  saveKbCandidate,
} = require("../lib/supabase");
const { getNotifyGroupId } = require("../lib/line-notify");
const { money } = require("../lib/money");

// 客人轉真人時，這些關鍵字屬於「流程觸發」而非知識缺口，不收集進 kb_candidates
const FLOW_TRIGGER_KEYWORDS = ["我要預約", "我要報價"];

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
const DEFAULT_SKIP_EXACT_KEYWORDS = [];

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
    .select("human_keywords, ai_resume_keywords, skip_exact_keywords, notify_group_id, teams_webhook_url")
    .limit(1)
    .single();

  cachedKeywords = {
    humanKeywords: (data?.human_keywords && data.human_keywords.length > 0) ? data.human_keywords : DEFAULT_HUMAN_KEYWORDS,
    aiResumeKeywords: (data?.ai_resume_keywords && data.ai_resume_keywords.length > 0) ? data.ai_resume_keywords : DEFAULT_AI_RESUME_KEYWORDS,
    skipExactKeywords: (data?.skip_exact_keywords && data.skip_exact_keywords.length > 0) ? data.skip_exact_keywords : DEFAULT_SKIP_EXACT_KEYWORDS,
    notifyGroupId: data?.notify_group_id || null,
    teamsWebhookUrl: data?.teams_webhook_url || null,
  };
  keywordsTime = now;

  return cachedKeywords;
}

// ============================================
// 客服群組通知（LINE + Microsoft Teams 雙軌）
// LINE 有月推播額度限制，因此同時 push 到 Teams Webhook 做備援。
// Teams URL 是 Power Automate flow trigger，預期收 { title, text } JSON。
// ============================================

/**
 * 推到 Teams（Power Automate webhook）— 一律 best-effort，失敗不影響 LINE
 * Flow 的「Post card in a chat or channel」直接把 request body 當 AdaptiveCard 解析，
 * 所以這裡直接送一張合法的 AdaptiveCard JSON。
 */
async function pushTeams(webhookUrl, title, text) {
  if (!webhookUrl) return;
  const card = {
    type: "AdaptiveCard",
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    version: "1.4",
    body: [
      { type: "TextBlock", size: "Large", weight: "Bolder", text: title, wrap: true },
      { type: "TextBlock", text, wrap: true, spacing: "Medium" },
    ],
  };
  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(card),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      // 不要 log 完整 URL（含 sig token），只記 host
      let host = "unknown";
      try { host = new URL(webhookUrl).host; } catch {}
      console.error(`[Teams] push 失敗 host=${host} status=${res.status} body=${body.slice(0, 200)}`);
    }
  } catch (err) {
    console.error("[Teams] push 例外：", err.message);
  }
}

/**
 * 判斷現在是否為非營業時間
 * 規則：週末整天 / 平日 21:00 後 / 平日 11:00 前
 * 時區固定 Asia/Taipei
 * 註：國定假日尚未自動判斷，需要另外建假日清單
 */
function isOffHours() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("zh-TW", {
      timeZone: "Asia/Taipei",
      weekday: "long",
      hour: "2-digit",
      hour12: false,
    }).formatToParts(new Date()).map((p) => [p.type, p.value])
  );
  const hour = parseInt(parts.hour, 10);
  const isWeekend = parts.weekday.includes("六") || parts.weekday.includes("日");
  return isWeekend || hour >= 21 || hour < 11;
}

/**
 * 轉真人時的回覆文字，依當下時段切換營業/非營業版
 */
function getHandoffReplyText(scenario = "manual") {
  const off = isOffHours();
  if (scenario === "quota") {
    return off
      ? "感謝您的耐心詢問 ✨ 接下來會由真人客服為您服務。目前為非營業時間，會在上班後盡快回覆您 🌙"
      : "感謝您的耐心詢問 ✨ 為了提供您更好的服務品質，接下來將由真人客服為您服務，請稍候！";
  }
  return off
    ? "好的！收到您的需求～ ✨ 目前為非營業時間，真人客服上班後會盡快回覆您 🌙"
    : "好的！收到您的需求～ ✨ 請稍候，我們的客服人員會盡快回覆您！";
}

/**
 * LINE 群組 push — 包成 helper 以便和 Teams 並行
 */
async function pushLineGroup(client, groupId, text) {
  if (!groupId) return;
  try {
    await client.pushMessage({
      to: groupId,
      messages: [{ type: "text", text }],
    });
  } catch (err) {
    console.error("[LINE] group push 失敗：", err.message);
  }
}

/**
 * 推播通知到客服群組
 */
async function notifyStaffGroup(client, groupId, teamsUrl, customerName, triggerMessage) {
  const title = `🔔 客人「${customerName}」需要真人客服！`;
  const body = `💬 「${triggerMessage}」\n\n請到 LINE OA 後台回覆。`;
  await Promise.allSettled([
    pushLineGroup(client, groupId, `${title}\n${body}`),
    pushTeams(teamsUrl, title, body),
  ]);
  console.log(`[Notify] handoff 通知已送出 group=${groupId || "-"} teams=${teamsUrl ? "yes" : "no"}`);
}

/**
 * AI 回「不太確定」時，推播給客服群組讓真人接手
 * 不切換 human 狀態 — AI 仍可繼續回覆，只是知會
 */
async function notifyAINotSure(client, groupId, teamsUrl, customerName, userQuestion) {
  if (!groupId && !teamsUrl) return;
  const title = `❓ AI 不確定答案，可能需要真人協助`;
  const body = `👤 客人：${customerName}\n💬 提問：「${userQuestion}」`;
  await Promise.allSettled([
    pushLineGroup(client, groupId, `${title}\n${body}`),
    pushTeams(teamsUrl, title, body),
  ]);
  console.log(`[NotifyAINotSure] 已送出 group=${groupId || "-"} teams=${teamsUrl ? "yes" : "no"}`);
}

/**
 * 漏訊息/異常事件推播到客服群組（重用 notify_group_id）
 * 結構：title 一行、details 多行，便於從手機快速判讀「Vercel 還是 LLM」
 */
async function notifyFailure(client, groupId, teamsUrl, title, details) {
  if (!groupId && !teamsUrl) {
    console.error("[NotifyFailure] 沒有任何通知通道（LINE / Teams 都未設定），跳過：", title);
    return;
  }
  const body = details.join("\n");
  await Promise.allSettled([
    pushLineGroup(client, groupId, [title, ...details].join("\n")),
    pushTeams(teamsUrl, title, body),
  ]);
}

function fmtAttempts(attempts) {
  if (!attempts || attempts.length === 0) return "（無模型嘗試紀錄）";
  return attempts
    .map((a) => `${a.ok ? "✅" : "❌"} ${a.model} ${a.latencyMs}ms${a.error ? ` (${a.error.slice(0, 80)})` : ""}`)
    .join("\n");
}

/**
 * 從 LINE 下載訊息附件（圖片/影片）的二進位內容
 * 回傳 { base64, mimeType }
 */
async function fetchLineMessageContent(messageId, channelAccessToken) {
  const res = await fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, {
    headers: { Authorization: `Bearer ${channelAccessToken}` },
  });
  if (!res.ok) {
    throw new Error(`LINE content fetch failed: ${res.status}`);
  }
  const mimeType = res.headers.get("content-type") || "image/jpeg";
  const buffer = Buffer.from(await res.arrayBuffer());
  // Claude vision 上限 5MB（base64 編碼後體積會放大約 33%）
  if (buffer.length > 5 * 1024 * 1024) {
    throw new Error("IMAGE_TOO_LARGE");
  }
  return { base64: buffer.toString("base64"), mimeType };
}

/**
 * 清掉 AI 偶爾冒出的 Markdown 語法（LINE 不支援，會顯示成一堆星號/井號）
 * 防呆用：不管模型多不聽話，送出前一律清乾淨
 * 注意：呼叫前 [IMG:url] 標記應已被抽走，這裡不會動到它
 */
function stripMarkdown(text) {
  if (!text) return text;
  return text
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 $2") // [文字](網址) → 文字 網址
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")                         // **粗體**
    .replace(/__([^_\n]+)__/g, "$1")                             // __粗體__
    .replace(/^#{1,6}[ \t]+/gm, "")                              // # 標題
    .replace(/^[ \t]*[*+][ \t]+/gm, "・")                        // markdown 列表 * / + → ・（列表要在斜體之前處理）
    .replace(/\*([^*\n]+)\*/g, "$1")                             // *斜體*（粗體已先處理掉，剩下的單顆星才是斜體）
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s.,!?)]|$)/g, "$1$2")     // _斜體_（限定詞邊界，避免動到 snake_case）
    .replace(/\n{3,}/g, "\n\n")                                  // 壓掉多餘空行
    .trim();
}

/**
 * 把 AI 回覆字串解析成 LINE messages 陣列
 * 規則：
 *   - AI 可在文字中夾 [IMG:https://...] 標記
 *   - 拆出文字 + 圖片，組成多則 LINE 訊息（先文字後圖）
 *   - LINE replyMessage 上限 5 則，超過會截掉
 *   - 圖片需是 HTTPS，previewImageUrl = originalContentUrl（簡單做法）
 */
function buildLineMessages(reply) {
  const imgPattern = /\[IMG:(https?:\/\/[^\]\s]+)\]/g;
  const imageUrls = [];
  let m;
  while ((m = imgPattern.exec(reply)) !== null) imageUrls.push(m[1]);
  const textPart = stripMarkdown(reply.replace(imgPattern, "").trim());

  const messages = [];
  if (textPart) messages.push({ type: "text", text: textPart });
  for (const url of imageUrls) {
    // 只接受 https 的 URL，LINE 不收 http
    if (!url.startsWith("https://")) continue;
    messages.push({ type: "image", originalContentUrl: url, previewImageUrl: url });
  }

  // 至少要有一則訊息；如果什麼都沒有（極端情況：reply 只含 [IMG:...] 但都不是 https），補一句 fallback
  if (messages.length === 0) messages.push({ type: "text", text: reply || "（系統忙碌中，請稍後再試）" });

  // LINE Reply API 上限 5 則
  return messages.slice(0, 5);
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
  // day tour 報價：客服在群組按「通過／駁回」按鈕（postback）
  if (event.type === "postback") {
    return handleQuoteReviewPostback(event, client);
  }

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
 * 客服在群組按「通過／駁回」day tour 報價
 *   通過 → 把金額報價送給客人；駁回 → 轉真人接手並請客人稍等
 */
async function handleQuoteReviewPostback(event, client) {
  const data = event.postback?.data || "";
  const m = data.match(/^quote_(approve|reject):(.+)$/);
  if (!m) return null;
  const action = m[1];
  const quoteId = m[2];

  // 只認客服通知群組按的按鈕：bot 若被拉進其他群，那個群不該有核准報價的權力
  const notifyGroupId = await getNotifyGroupId();
  const fromGroupId = event.source?.groupId || event.source?.roomId || null;
  if (!notifyGroupId || fromGroupId !== notifyGroupId) {
    console.warn(`[QuoteReview] 非通知群組的核准操作，已忽略（from=${fromGroupId}）`);
    return null;
  }

  const { data: q } = await supabase.from("pending_quotes").select("*").eq("id", quoteId).single();
  if (!q) return replyText(client, event, "⚠️ 找不到這筆報價（可能已被清除）");

  const reviewer = event.source?.userId || "group";
  const now = new Date().toISOString();

  if (action === "approve") {
    const custMsg = buildQuoteCustomerMessage(q);
    // 先「搶單」再推播：status 從 pending 換成 sent 這步帶上 .eq("status","pending")，
    // 兩個客服同時按（或後台同時處理）只會有一邊搶到，客人不會收到兩次報價
    const { data: claimed } = await supabase
      .from("pending_quotes")
      .update({
        status: "sent", final_price: q.total_price, customer_message: custMsg,
        reviewed_by: reviewer, reviewed_at: now,
      })
      .eq("id", quoteId)
      .eq("status", "pending")
      .select("id");
    if (!claimed || claimed.length === 0) return replyText(client, event, "ℹ️ 這筆報價已經被處理過了，不重複送出。");

    try {
      await client.pushMessage({ to: q.line_user_id, messages: [{ type: "text", text: custMsg }] });
    } catch (e) {
      // 推播失敗就把單放回 pending，否則會變成「系統說已送出、客人卻沒收到」
      console.error("[QuoteReview] push to customer failed:", e.message);
      await supabase.from("pending_quotes")
        .update({ status: "pending", final_price: null, customer_message: null, reviewed_by: null, reviewed_at: null })
        .eq("id", quoteId);
      return replyText(client, event, "⚠️ 送給客人時失敗了，這筆已退回待審，請稍後再試一次。");
    }
    await saveMessage(q.line_user_id, "assistant", custMsg, 0);
    return replyText(client, event, `✅ 已送出報價給客人\n${q.activity_label} ${q.guest_count}人｜${money(q.total_price, q.currency)}`);
  }

  // reject → 轉真人（同樣先搶單）
  const { data: claimed } = await supabase
    .from("pending_quotes")
    .update({ status: "rejected", reviewed_by: reviewer, reviewed_at: now })
    .eq("id", quoteId)
    .eq("status", "pending")
    .select("id");
  if (!claimed || claimed.length === 0) return replyText(client, event, "ℹ️ 這筆報價已經被處理過了，不重複處理。");

  await switchToHuman(q.line_user_id);
  const notice = "不好意思～這部分我幫你轉給真人客服再確認一下，稍等他們會盡快回覆你 🙏";
  await client.pushMessage({ to: q.line_user_id, messages: [{ type: "text", text: notice }] });
  await saveMessage(q.line_user_id, "assistant", notice, 0);
  return replyText(client, event, `已駁回並轉真人接手：${q.activity_label} ${q.guest_count}人`);
}

// 送給客人的報價話術
// unit_price 為 null = 整團固定價（tier_unit 是 day/round），沒有「每人」可講
function buildQuoteCustomerMessage(q) {
  const priceLine = q.unit_price == null
    ? `共 ${money(q.total_price, q.currency)}`
    : `每人 ${money(q.unit_price, q.currency)}，共 ${money(q.total_price, q.currency)}`;
  const dateLine = q.tour_date ? `・${q.tour_date}` : "";
  return `幫你把費用算好囉！🌊\n\n「${q.activity_label}」${dateLine}・${q.guest_count} 人\n${priceLine}\n\n想預約或有其他問題都可以直接跟我說喔～`;
}

function replyText(client, event, text) {
  return client.replyMessage({ replyToken: event.replyToken, messages: [{ type: "text", text }] });
}

/**
 * 處理單一 LINE event（1對1聊天）
 */
async function handleEvent(event, client) {
  // 群組訊息走另一個 handler
  if (event.source.type === "group" || event.source.type === "room") {
    return handleGroupEvent(event, client);
  }

  if (event.type !== "message") return null;
  // 只處理文字與圖片，其他類型（貼圖/影片/音訊/地點/檔案）暫不處理
  if (event.message.type !== "text" && event.message.type !== "image") {
    return null;
  }

  const handlerT0 = Date.now();
  const userId = event.source.userId;
  const isImageMessage = event.message.type === "image";
  const userMessage = isImageMessage ? "[圖片訊息]" : event.message.text.trim();

  console.log(`[${userId}] 收到: ${userMessage}`);

  const [{ status, tokensUsed }, { humanKeywords, aiResumeKeywords, skipExactKeywords, notifyGroupId, teamsWebhookUrl }] = await Promise.all([
    getUserStatus(userId),
    getKeywords(),
  ]);

  // 訊息「完全等於」忽略關鍵字 → 不回覆、不打 LLM（仍存進對話紀錄供後台查看）
  if (skipExactKeywords.includes(userMessage)) {
    console.log(`[${userId}] skip exact keyword matched: "${userMessage}"`);
    await saveMessage(userId, "user", userMessage);
    return null;
  }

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

    // 收集 FAQ 候選：若觸發詞屬於知識缺口（非「我要預約/報價」等流程詞），
    // 把客人「前一則訊息」記下來給後台審核加入 FAQ
    const isFlowTrigger = FLOW_TRIGGER_KEYWORDS.some((kw) => userMessage.includes(kw));
    if (!isFlowTrigger) {
      const history = await getRecentMessages(userId, 5);
      const lastUserMsg = [...history].reverse().find((m) => m.role === "user");
      if (lastUserMsg) {
        const ctx = history.slice(-5).map((m) => `${m.role === "user" ? "客" : "AI"}: ${m.content}`).join("\n");
        await saveKbCandidate({
          rawQuestion: lastUserMsg.content,
          triggerType: "human_handoff",
          lineUserId: userId,
          context: ctx,
        });
      }
    }

    // 推播通知到客服群組（LINE + Teams 雙軌）
    // 注意：必須 await，否則 handleEvent return 後 Vercel 會 kill function 導致 Teams 還沒送完
    // 與 replyMessage 並行：客人秒收 reply，function 等到通知完成才結束
    const { notifyGroupId: nGid, teamsWebhookUrl: nTeams } = await getKeywords();
    const tasksHandoff = [
      client.replyMessage({
        replyToken: event.replyToken,
        messages: [
          {
            type: "text",
            text: getHandoffReplyText("manual"),
          },
        ],
      }),
    ];
    if (nGid || nTeams) {
      const name = await getDisplayName(client, userId);
      tasksHandoff.push(notifyStaffGroup(client, nGid, nTeams, name, userMessage));
    }
    await Promise.all(tasksHandoff);
    return;
  }

  // 檢查 token 額度
  if (isOverLimit(tokensUsed)) {
    await switchToHuman(userId);
    await saveMessage(userId, "user", userMessage);

    // 推播通知到客服群組（LINE + Teams 雙軌）— 同上，await + 並行
    const { notifyGroupId: nGid2, teamsWebhookUrl: nTeams2 } = await getKeywords();
    const tasksTokenLimit = [
      client.replyMessage({
        replyToken: event.replyToken,
        messages: [
          {
            type: "text",
            text: getHandoffReplyText("quota"),
          },
        ],
      }),
    ];
    if (nGid2 || nTeams2) {
      const name = await getDisplayName(client, userId);
      tasksTokenLimit.push(notifyStaffGroup(client, nGid2, nTeams2, name, "（AI 額度用完，自動轉真人）"));
    }
    await Promise.all(tasksTokenLimit);
    return;
  }

  // AI 回覆
  const aiCallT0 = Date.now();
  try {
    let result;
    if (isImageMessage) {
      // 下載 LINE 圖片 → 餵給 Claude vision
      const config = await getLineConfig();
      const { base64, mimeType } = await fetchLineMessageContent(event.message.id, config.channelAccessToken);
      result = await getAIReplyForImage(userId, base64, mimeType);
    } else {
      result = await getAIReply(userId, userMessage);
    }
    const { reply, skip, aiLatencyMs, modelUsed, attempts } = result;
    const totalMs = Date.now() - handlerT0;

    if (skip) {
      console.log(`[OK-SKIP] user=${userId} total=${totalMs}ms ai=${aiLatencyMs}ms model=${modelUsed}`);
      return;
    }

    // 嘗試 reply；若 replyToken 過期或失敗，改用 push 兜底
    // buildLineMessages 會解析 [IMG:url] 標記拆成「文字 + 圖片」多則訊息
    try {
      await client.replyMessage({
        replyToken: event.replyToken,
        messages: buildLineMessages(reply),
      });
      console.log(`[OK] user=${userId} total=${totalMs}ms ai=${aiLatencyMs}ms model=${modelUsed} attempts=${attempts?.length || 1}`);

      // AI 表示不確定 → 推一則給客服群組（不切真人模式，AI 仍正常回覆）
      // 必須 await，否則 function 結束時通知還沒送完
      if (typeof reply === "string" && reply.includes("不太確定") && (notifyGroupId || teamsWebhookUrl)) {
        const displayName = await getDisplayName(client, userId).catch(() => "未知客人");
        await notifyAINotSure(client, notifyGroupId, teamsWebhookUrl, displayName, userMessage);
      }
    } catch (replyErr) {
      console.error(`[ReplyFail] ${replyErr.message} — fallback to push`);
      const displayName = await getDisplayName(client, userId);
      try {
        await client.pushMessage({
          to: userId,
          messages: buildLineMessages(reply),
        });
        await notifyFailure(client, notifyGroupId, teamsWebhookUrl, "⚠️ replyToken 失效，已改用 push 補送", [
          `客人：${displayName} (${userId.slice(0, 8)}…)`,
          `訊息：「${userMessage.slice(0, 60)}」`,
          `total=${totalMs}ms ai=${aiLatencyMs}ms model=${modelUsed}`,
          `replyError: ${replyErr.message.slice(0, 120)}`,
        ]);
      } catch (pushErr) {
        await notifyFailure(client, notifyGroupId, teamsWebhookUrl, "🚨 漏訊息！reply 與 push 都失敗", [
          `客人：${displayName} (${userId.slice(0, 8)}…)`,
          `訊息：「${userMessage.slice(0, 60)}」`,
          `total=${totalMs}ms ai=${aiLatencyMs}ms model=${modelUsed}`,
          `replyError: ${replyErr.message.slice(0, 80)}`,
          `pushError: ${pushErr.message.slice(0, 80)}`,
        ]);
      }
    }
    return;
  } catch (err) {
    const aiMs = Date.now() - aiCallT0;
    const totalMs = Date.now() - handlerT0;
    const attempts = err.attempts || [];
    console.error(`[AI Fail] user=${userId} total=${totalMs}ms ai=${aiMs}ms err=${err.message}`);

    // IMAGE_TOO_LARGE 屬於預期錯誤，不推群組
    if (err.message === "IMAGE_TOO_LARGE") {
      return client.replyMessage({
        replyToken: event.replyToken,
        messages: [{ type: "text", text: "這張圖片太大了 📸 請壓縮到 5MB 以內再傳給我喔～" }],
      }).catch(() => {});
    }

    // 推播失敗事件給客服群組（含時間明細，協助判斷 Vercel vs LLM）
    const displayName = await getDisplayName(client, userId).catch(() => "未知客人");
    await notifyFailure(client, notifyGroupId, teamsWebhookUrl, isImageMessage ? "🚨 AI 看圖失敗" : "🚨 AI 漏訊息（全部模型失敗）", [
      `客人：${displayName} (${userId.slice(0, 8)}…)`,
      `訊息：「${userMessage.slice(0, 80)}」`,
      `total=${totalMs}ms（webhook 進入到失敗）`,
      `ai_call=${aiMs}ms（含所有 model 嘗試）`,
      `last_error: ${err.message.slice(0, 120)}`,
      `attempts:`,
      fmtAttempts(attempts),
      `→ 客人會看到「系統暫時忙碌中」的兜底訊息`,
    ]);

    try {
      return await client.replyMessage({
        replyToken: event.replyToken,
        messages: [
          {
            type: "text",
            text: "抱歉，系統暫時忙碌中 😅 請稍後再試，或輸入「真人客服」由專人為您服務！",
          },
        ],
      });
    } catch (replyErr) {
      // 兜底訊息也送不出去 → 通知群組，避免完全靜默
      console.error(`[FallbackReplyFail] ${replyErr.message}`);
      await notifyFailure(client, notifyGroupId, teamsWebhookUrl, "🚨 兜底訊息也送不出去（replyToken 已死）", [
        `客人：${displayName} (${userId.slice(0, 8)}…)`,
        `訊息：「${userMessage.slice(0, 60)}」`,
        `replyError: ${replyErr.message.slice(0, 120)}`,
        `→ 客人完全沒收到任何回覆`,
      ]);
    }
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
    const results = await Promise.allSettled(events.map((event) => handleEvent(event, client)));

    // 一個 event 失敗不再讓整批回 500（避免 LINE 重送造成連鎖失效）
    const rejected = results.filter((r) => r.status === "rejected");
    if (rejected.length > 0) {
      const { notifyGroupId, teamsWebhookUrl } = await getKeywords();
      for (const r of rejected) {
        console.error("[Webhook] handleEvent rejected:", r.reason?.message || r.reason);
      }
      await notifyFailure(client, notifyGroupId, teamsWebhookUrl, "🚨 Webhook 內有 event 處理失敗", [
        `${rejected.length}/${events.length} 失敗`,
        ...rejected.slice(0, 3).map((r, i) => `[${i + 1}] ${(r.reason?.message || String(r.reason)).slice(0, 120)}`),
        `→ 整批仍回 200，避免 LINE 重送`,
      ]);
    }

    return res.status(200).json({ success: true, total: events.length, failed: rejected.length });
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
