// ============================================
// LINE 群組推播（day tour 待審報價）
// 讀 ai_config 的 LINE token 與 notify_group_id，送 Flex 卡片到客服群組
// ============================================

const { messagingApi } = require("@line/bot-sdk");
const { supabase } = require("./supabase");
const { money } = require("./money");

async function getLineClientAndGroup() {
  const { data } = await supabase
    .from("ai_config")
    .select("line_channel_access_token, notify_group_id")
    .limit(1)
    .single();

  const token = data?.line_channel_access_token || process.env.LINE_CHANNEL_ACCESS_TOKEN || "";
  const groupId = data?.notify_group_id || null;
  if (!token) return { client: null, groupId };
  return { client: new messagingApi.MessagingApiClient({ channelAccessToken: token }), groupId };
}

/** 客服通知群組的 groupId（webhook 用來驗證核准按鈕確實來自這個群） */
async function getNotifyGroupId() {
  const { data } = await supabase.from("ai_config").select("notify_group_id").limit(1).single();
  return data?.notify_group_id || null;
}

/**
 * 把一筆待審 day tour 報價推到客服群組，附「通過 / 駁回」按鈕（postback）
 * @param {object} quote pending_quotes 的一列
 * @returns {Promise<boolean>} 是否成功送出
 */
async function pushQuoteReviewToGroup(quote) {
  const { client, groupId } = await getLineClientAndGroup();
  if (!client || !groupId) {
    console.error("[QuoteReview] 無 LINE token 或 notify_group_id 未設定，略過群組推播");
    return false;
  }

  const userTail = (quote.line_user_id || "").slice(-6);
  const cur = quote.currency;
  const flex = {
    type: "flex",
    altText: `🆕 待確認報價：${quote.activity_label} ${quote.guest_count}人 ${money(quote.total_price, cur)}`,
    contents: {
      type: "bubble",
      header: {
        type: "box",
        layout: "vertical",
        contents: [{ type: "text", text: "🆕 待確認報價（一日遊）", weight: "bold", size: "md", color: "#1DB446" }],
      },
      body: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        contents: [
          row("活動", quote.activity_label || quote.activity_code),
          row("出發", quote.tour_date || "—"),
          row("人數", `${quote.guest_count} 人`),
          // unit_price 為 null = tier_unit 是 day/round 的整團固定價，沒有「每人」可講
          ...(quote.unit_price == null ? [] : [row("每人", money(quote.unit_price, cur))]),
          row("總計", money(quote.total_price, cur), "#1DB446", "bold"),
          row("客人", `…${userTail}`, "#AAAAAA"),
          { type: "text", text: "AI 已算好，通過才會把金額送給客人", size: "xxs", color: "#AAAAAA", wrap: true, margin: "md" },
        ],
      },
      footer: {
        type: "box",
        layout: "horizontal",
        spacing: "sm",
        contents: [
          {
            type: "button",
            style: "primary",
            color: "#1DB446",
            action: { type: "postback", label: "✅ 通過送出", data: `quote_approve:${quote.id}`, displayText: "通過送出報價" },
          },
          {
            type: "button",
            style: "secondary",
            action: { type: "postback", label: "❌ 駁回", data: `quote_reject:${quote.id}`, displayText: "駁回，轉真人" },
          },
        ],
      },
    },
  };

  await client.pushMessage({ to: groupId, messages: [flex] });
  return true;
}

function row(label, value, valueColor = "#555555", weight = "regular") {
  return {
    type: "box",
    layout: "baseline",
    contents: [
      { type: "text", text: label, size: "sm", color: "#AAAAAA", flex: 2 },
      { type: "text", text: String(value), size: "sm", color: valueColor, weight, flex: 5, wrap: true },
    ],
  };
}

module.exports = { pushQuoteReviewToGroup, getNotifyGroupId };
