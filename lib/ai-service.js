const Anthropic = require("@anthropic-ai/sdk");
const { getSystemPrompt } = require("./hotel-knowledge");
const { supabase, getRecentMessages, saveMessage, addTokenUsage, getCustomerNotes } = require("./supabase");
const { createDraftBooking } = require("./booking-service");

// ============================================
// Model Selection (rotation strategies)
// ============================================

let cachedModels = null;
let cachedConfig = null;
let cacheTime = 0;
const CACHE_TTL = 60 * 1000; // 1 minute

async function getActiveModelsAndConfig() {
  const now = Date.now();
  if (cachedModels && cachedConfig && now - cacheTime < CACHE_TTL) {
    return { models: cachedModels, config: cachedConfig };
  }

  const [modelsRes, configRes] = await Promise.all([
    supabase
      .from("ai_models")
      .select("*")
      .eq("active", true)
      .order("weight", { ascending: false }),
    supabase.from("ai_config").select("*").limit(1).single(),
  ]);

  cachedModels = modelsRes.data || [];
  cachedConfig = configRes.data || { rotation_strategy: "primary_fallback", last_model_index: 0 };
  cacheTime = now;

  return { models: cachedModels, config: cachedConfig };
}

async function selectModel() {
  const { models, config } = await getActiveModelsAndConfig();

  if (models.length === 0) {
    return {
      provider: "anthropic",
      model_id: "claude-sonnet-4-6-20250514",
      api_key: process.env.ANTHROPIC_API_KEY,
      base_url: null,
      max_tokens: 500,
    };
  }

  if (models.length === 1) return models[0];

  switch (config.rotation_strategy) {
    case "round_robin": {
      const idx = (config.last_model_index + 1) % models.length;
      supabase.from("ai_config").update({ last_model_index: idx }).eq("id", config.id).then(() => {});
      cachedConfig = { ...config, last_model_index: idx };
      return models[idx];
    }
    case "random":
    case "weighted": {
      const total = models.reduce((sum, m) => sum + m.weight, 0);
      let r = Math.random() * total;
      for (const model of models) {
        r -= model.weight;
        if (r <= 0) return model;
      }
      return models[0];
    }
    case "primary_fallback":
    default:
      return models[0];
  }
}

// ============================================
// Tour types cache (for booking tool)
// ============================================

let cachedTourTypes = null;
let tourTypesTime = 0;

async function getTourTypes() {
  const now = Date.now();
  if (cachedTourTypes && now - tourTypesTime < CACHE_TTL) return cachedTourTypes;

  const { data } = await supabase
    .from("tour_types")
    .select("code, name")
    .eq("active", true)
    .order("code");

  cachedTourTypes = data || [];
  tourTypesTime = now;
  return cachedTourTypes;
}

// ============================================
// Fetch existing bookings for a LINE user
// ============================================

async function getExistingBookings(lineUserId) {
  const { data } = await supabase
    .from("bookings")
    .select("booking_number, status, start_date, end_date, representative_name, tour_types(name)")
    .eq("line_user_id", lineUserId)
    .neq("status", "cancelled")
    .order("created_at", { ascending: false })
    .limit(5);
  return data || [];
}

// ============================================
// Tool definition for creating draft bookings
// ============================================

const CREATE_BOOKING_TOOL = {
  name: "create_draft_booking",
  description: "當客人提供了足夠的預訂資訊（行程類型、日期、人數、代表人姓名），呼叫此工具建立草稿訂單。建立後系統會通知主管確認報價。",
  input_schema: {
    type: "object",
    properties: {
      tour_type_code: {
        type: "string",
        description: "行程類型代碼，必須是可用行程之一",
      },
      start_date: {
        type: "string",
        description: "行程開始日期，格式 YYYY-MM-DD",
      },
      end_date: {
        type: "string",
        description: "行程結束日期，格式 YYYY-MM-DD。一日遊則與 start_date 相同",
      },
      guest_count: {
        type: "integer",
        description: "旅客人數",
      },
      representative_name: {
        type: "string",
        description: "代表人姓名（中文或英文皆可）",
      },
      representative_contact: {
        type: "string",
        description: "代表人聯絡方式（電話、email 等，客人沒提供可省略）",
      },
      special_notes: {
        type: "string",
        description: "客人提到的特殊需求或備註",
      },
    },
    required: ["tour_type_code", "start_date", "end_date", "guest_count", "representative_name"],
  },
};

// ============================================
// Provider-specific API calls
// ============================================

async function callAnthropic(model, systemPrompt, messages, tools) {
  const client = new Anthropic({ apiKey: model.api_key });
  const params = {
    model: model.model_id,
    max_tokens: model.max_tokens || 500,
    system: systemPrompt,
    messages,
  };
  if (tools && tools.length > 0) {
    params.tools = tools;
  }

  const response = await client.messages.create(params);
  const totalTokens = response.usage.input_tokens + response.usage.output_tokens;

  // Check if the model wants to use a tool
  const toolUse = response.content.find((c) => c.type === "tool_use");
  if (toolUse) {
    return { toolCall: toolUse, totalTokens };
  }

  const textBlock = response.content.find((c) => c.type === "text");
  return { reply: textBlock?.text || "", totalTokens };
}

async function callOpenAICompatible(model, systemPrompt, messages) {
  const baseUrl = model.base_url || "https://api.openai.com/v1";
  const url = `${baseUrl}/chat/completions`;

  const body = {
    model: model.model_id,
    max_tokens: model.max_tokens || 500,
    messages: [
      { role: "system", content: systemPrompt },
      ...messages,
    ],
  };

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${model.api_key}`,
    },
    body: JSON.stringify(body),
  });

  const data = await res.json();
  if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));

  return {
    reply: data.choices[0].message.content,
    totalTokens: (data.usage?.total_tokens) || 0,
  };
}

async function callModel(model, systemPrompt, messages, tools) {
  if (model.provider === "anthropic") {
    return callAnthropic(model, systemPrompt, messages, tools);
  }
  // Non-Anthropic providers don't support tools, call without
  return callOpenAICompatible(model, systemPrompt, messages);
}

// ============================================
// Handle tool calls (create draft booking)
// ============================================

async function handleCreateBooking(lineUserId, input) {
  try {
    const result = await createDraftBooking({ line_user_id: lineUserId, ...input });
    if (result.success) {
      return {
        success: true,
        message: `訂單 ${result.booking_number} 已建立，我們的團隊會儘快確認內容並提供正式報價給您！`,
      };
    }
    return { success: false, message: result.error || "建立訂單失敗" };
  } catch (err) {
    console.error("[Tool] create_draft_booking error:", err.message);
    return { success: false, message: "系統忙碌中，請稍後再試" };
  }
}

// ============================================
// Main entry point
// ============================================

async function getAIReply(lineUserId, userMessage) {
  const [history, systemPrompt, customerNotes, tourTypes, existingBookings] = await Promise.all([
    getRecentMessages(lineUserId),
    getSystemPrompt(),
    getCustomerNotes(lineUserId),
    getTourTypes(),
    getExistingBookings(lineUserId),
  ]);

  // 組合 system prompt
  let finalSystemPrompt = systemPrompt;

  // 加入可用行程類型
  if (tourTypes.length > 0) {
    const tourList = tourTypes.map((t) => `- ${t.code}: ${t.name}`).join("\n");
    finalSystemPrompt += `\n\n## 可用行程類型\n${tourList}`;
  }

  // 加入客人現有訂單狀態
  if (existingBookings.length > 0) {
    const statusLabel = { draft: "待確認", quoted: "已報價", open: "已接單/已付訂金", completed: "已完成" };
    const bookingList = existingBookings.map((b) =>
      `- ${b.booking_number}：${b.tour_types?.name || "行程"} ${b.start_date}~${b.end_date}，狀態＝${statusLabel[b.status] || b.status}`
    ).join("\n");
    finalSystemPrompt += `\n\n## 此客人現有訂單
${bookingList}

重要：
・如果客人已有「已報價 (quoted)」的訂單，客人回覆「確認」或類似肯定語時，代表他們接受報價，請引導他們付訂金（例如：「太好了！請匯款訂金後告訴我們，我們會幫你確認行程喔 ✨」）。
・如果客人已有「待確認 (draft)」的訂單，代表訂單正在等真人客服確認，請告訴客人耐心等待。
・如果客人想預訂新的/另一個行程，請引導他輸入【我要預約】由真人客服協助。`;
  }

  // 加入客服備註
  if (customerNotes.length > 0) {
    const notesText = customerNotes.map((n) => `- ${n.content}（by ${n.created_by}）`).join("\n");
    finalSystemPrompt += `\n\n【客服人員對此客人的備註，請參考但不要直接提及這些備註】\n${notesText}`;
  }

  const messages = [
    ...history.map((msg) => ({ role: msg.role, content: msg.content })),
    { role: "user", content: userMessage },
  ];

  const { models } = await getActiveModelsAndConfig();
  const selectedModel = await selectModel();
  const tryOrder = [selectedModel, ...models.filter((m) => m.id !== selectedModel.id)];

  let lastError = null;
  const attempts = [];

  for (const model of tryOrder) {
    const modelLabel = model.name || model.model_id;
    const t0 = Date.now();
    try {
      console.log(`[AI] Trying model: ${modelLabel} (${model.provider})`);

      // 不報價模式：AI 不自動建單，請客人輸入【我要預約】轉真人客服
      const tools = [];
      const result = await callModel(model, finalSystemPrompt, messages, tools);
      const latencyMs = Date.now() - t0;
      attempts.push({ model: modelLabel, ok: true, latencyMs });

      let reply;
      let totalTokens = result.totalTokens;

      if (result.toolCall) {
        // AI wants to create a draft booking
        console.log("[AI] Tool call: create_draft_booking", JSON.stringify(result.toolCall.input));
        const toolResult = await handleCreateBooking(lineUserId, result.toolCall.input);

        // Send tool result back to AI to get a natural language response
        const followUp = await callAnthropic(model, finalSystemPrompt, [
          ...messages,
          { role: "assistant", content: [result.toolCall] },
          {
            role: "user",
            content: [{
              type: "tool_result",
              tool_use_id: result.toolCall.id,
              content: JSON.stringify(toolResult),
            }],
          },
        ], []);

        reply = followUp.reply || toolResult.message;
        totalTokens += followUp.totalTokens || 0;
      } else {
        reply = result.reply;
      }

      // 如果 AI 回 __SKIP__，代表這次不要回覆客人
      // 仍記錄 user 訊息與 token，但不把 __SKIP__ 存進 assistant 歷史（避免污染後續上下文）
      if (typeof reply === "string" && reply.trim() === "__SKIP__") {
        await saveMessage(lineUserId, "user", userMessage, 0);
        await addTokenUsage(lineUserId, totalTokens);
        console.log("[AI] __SKIP__ returned, no message will be sent to customer");
        return { skip: true, totalTokens, modelUsed: modelLabel, aiLatencyMs: latencyMs, attempts };
      }

      // Save messages & track tokens
      await saveMessage(lineUserId, "user", userMessage, 0);
      await saveMessage(lineUserId, "assistant", reply, totalTokens);
      await addTokenUsage(lineUserId, totalTokens);

      return { reply, totalTokens, modelUsed: modelLabel, aiLatencyMs: latencyMs, attempts };
    } catch (err) {
      const latencyMs = Date.now() - t0;
      attempts.push({ model: modelLabel, ok: false, latencyMs, error: err.message });
      console.error(`[AI] Model ${modelLabel} failed after ${latencyMs}ms:`, err.message);
      lastError = err;
      cachedModels = null;
    }
  }

  const finalErr = lastError || new Error("No AI models available");
  finalErr.attempts = attempts;
  throw finalErr;
}

module.exports = { getAIReply };
