const Anthropic = require("@anthropic-ai/sdk");
const { getSystemPrompt } = require("./hotel-knowledge");
const {
  supabase,
  getRecentMessages,
  saveMessage,
  addTokenUsage,
  getCustomerNotes,
  saveKbCandidate,
  getCustomerProfile,
  upsertCustomerProfile,
} = require("./supabase");
const { createDraftBooking } = require("./booking-service");
const { DAY_TOUR_ACTIVITIES, resolveDayTourPrice, isValidDateStr } = require("./day-tour-pricing");
const { pushQuoteReviewToGroup } = require("./line-notify");

// 用來偵測 AI 回覆「不確定」的關鍵字，命中代表這題不在 FAQ 涵蓋範圍 → 收集成候選
const LOW_CONFIDENCE_PATTERNS = ["不太確定", "不確定", "不太清楚", "不清楚", "再請真人", "轉真人客服", "幫您轉真人"];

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

// 依現有訂單判斷客人階段：
//   有「已付訂金 (open) / 已完成 (completed)」的訂單 = 報名後
//   其餘（沒訂單 / draft 待確認 / quoted 已報價）= 報名前，仍屬售前對話
function computeStage(existingBookings) {
  const isPost = existingBookings.some((b) => b.status === "open" || b.status === "completed");
  return isPost ? "post" : "pre";
}

// ============================================
// 撈「未來可查詢範圍內」尚未開團的開團清單
// 用途：讓 AI 不用呼叫工具就能答「最近什麼時候有 XX 團」這種通用問題
// 規則：
//   - 可查詢範圍 = 從今天起往後 7 個整月（到該月月底）
//     （報名仍限 6 個月內，但查詢拉到 7 個月，跨年等較遠的團 AI 也看得到、答得出）
//   - 計算每團「已報名 / 上限」（已報 = open 訂單下未取消 guests）
//   - 已滿團也保留（標記「已滿」），讓 AI 知道別推薦
// ============================================

const QUERY_WINDOW_MONTHS = 7; // AI 可查詢的開團範圍（月）
const BOOKING_WINDOW_MONTHS = 6; // 滾動式預約：只開放未來 N 個月內出發（含私人團與併團，一律擋）

// 「台北時區的今天」，YYYY-MM-DD（純日期運算，不受伺服器時區影響）
function tpeTodayStr() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

// 預約窗結束日（今天 +N 個月）。用 Date.UTC 直接加月份會在月底溢位
// （8/31 +6 → month index 13 = 2027-02-31 → 滾成 3/3），所以先把「日」clamp 到目標月的最後一天。
function bookingWindowEndStr(months = BOOKING_WINDOW_MONTHS) {
  const [y, m, d] = tpeTodayStr().split("-").map(Number);
  const targetMonthIdx = m - 1 + months;
  const lastDayOfTarget = new Date(Date.UTC(y, targetMonthIdx + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, targetMonthIdx, Math.min(d, lastDayOfTarget)))
    .toISOString()
    .slice(0, 10);
}

async function getUpcomingGroups() {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  // 往後第 N 個月的「月底」：new Date(年, 月index + N + 1, 0)
  const future = new Date(now.getFullYear(), now.getMonth() + QUERY_WINDOW_MONTHS + 1, 0);
  const futureStr = future.toISOString().slice(0, 10);

  // 同時撈 blackout periods，用來過濾掉跟休息期重疊的團
  const [groupsRes, blackoutsRes] = await Promise.all([
    supabase
      .from("groups")
      .select("id, group_number, start_date, end_date, max_guests, tour_types(code, name)")
      .gte("start_date", today)
      .lte("start_date", futureStr)
      .order("start_date", { ascending: true }),
    supabase
      .from("system_blackout_periods")
      .select("start_date, end_date")
      .eq("active", true),
  ]);

  const groups = groupsRes.data || [];
  const blackouts = blackoutsRes.data || [];

  if (groups.length === 0) return [];

  // 過濾掉跟任何 blackout 期間重疊的團（避免推薦休息期內的團）
  const overlapsBlackout = (g) =>
    blackouts.some((b) => g.start_date <= b.end_date && g.end_date >= b.start_date);
  const filteredGroups = groups.filter((g) => !overlapsBlackout(g));

  // 算每團已報名人數
  const result = [];
  for (const g of filteredGroups) {
    const { data: bookings } = await supabase
      .from("bookings")
      .select("id")
      .eq("group_id", g.id)
      .eq("status", "open");
    const bookingIds = (bookings || []).map((b) => b.id);

    let currentGuests = 0;
    if (bookingIds.length > 0) {
      const { count } = await supabase
        .from("guests")
        .select("*", { count: "exact", head: true })
        .in("booking_id", bookingIds)
        .eq("is_cancelled", false);
      currentGuests = count || 0;
    }

    const max = g.max_guests;
    const isFull = max != null && currentGuests >= max;
    result.push({
      start_date: g.start_date,
      end_date: g.end_date,
      tour_name: g.tour_types?.name || "",
      tour_code: g.tour_types?.code || "",
      group_number: g.group_number,
      current_guests: currentGuests,
      max_guests: max,
      is_full: isFull,
    });
  }
  return result;
}

// ============================================
// Tool definition for creating draft bookings
// ============================================

const CHECK_AVAILABILITY_TOOL = {
  name: "check_tour_availability",
  description: "查詢指定日期能不能報名/開團。會回報：(1) 該日的併團是否還有名額 (2) 該日有沒有導遊有空（可開私人團/一日遊）。客人問「X 月 X 日能不能報？」「有沒有 XX 團？」「我想開私人團，那天可以嗎？」時呼叫。",
  input_schema: {
    type: "object",
    properties: {
      date: {
        type: "string",
        description: "客人想參加的日期，格式 YYYY-MM-DD（如果客人說「下週六」之類，請先用今天日期算出實際日期）",
      },
      tour_type_code: {
        type: "string",
        description: "客人指定的行程類型代碼（可選，沒指定則回報該日所有併團）",
      },
      guest_count: {
        type: "integer",
        description: "客人預計人數（可選，用於判斷併團剩餘名額夠不夠）",
      },
    },
    required: ["date"],
  },
};

const QUOTE_DAY_TOUR_TOOL = {
  name: "quote_day_tour",
  description:
    "查詢並試算「一日遊（day tour）」報價。當客人詢問一日遊（併船／包船／快艇／陸遊／水肺潛水）的價格時呼叫。**必須先問到「人數」和「出發日期」才能呼叫**，缺哪個就先向客人問哪個（價格會依日期不同，連假有加價，所以日期不能省略也不能自己猜）。系統會算價並送內部確認，你不會拿到金額、也絕對不可以自己報任何價格。",
  input_schema: {
    type: "object",
    properties: {
      activity_code: {
        type: "string",
        enum: DAY_TOUR_ACTIVITIES.map((a) => a.code),
        description:
          "一日遊類別：" +
          DAY_TOUR_ACTIVITIES.map((a) => `${a.code}=${a.label}（${a.aliases.join("、")}）`).join("；"),
      },
      guest_count: {
        type: "integer",
        description: "參加人數（必填；客人沒說就先問「幾位參加」再呼叫）",
      },
      tour_date: {
        type: "string",
        description:
          "出發日期，格式必須是 YYYY-MM-DD（必填）。客人只說「中秋連假」「過年」這種節慶詞時不要自己推算，先請他給明確西曆日期再呼叫。",
      },
    },
    required: ["activity_code", "guest_count", "tour_date"],
  },
};

const UPDATE_PROFILE_TOOL = {
  name: "update_customer_profile",
  description: "更新客人的長期偏好/事實清單。當對話中得知客人的長期偏好（喜歡浮潛、不吃辣、害怕水母等）、家庭組成（夫妻、3 大 2 小）、過敏、特殊需求、生日等「跨對話也適用」的事實時呼叫此工具。整份清單會被覆寫，所以呼叫時請納入既有事實 + 新事實。不要記錄暫時性資訊（例如「等等回」、「今天身體不舒服」）。",
  input_schema: {
    type: "object",
    properties: {
      preferences: {
        type: "string",
        description: "客人偏好/事實的完整條列清單（會整份覆蓋舊資料）。格式：每行一個事實，前面加「・」。範例：\n・喜歡浮潛和深潛\n・不吃辣\n・夫妻 + 2 個小孩（5、8 歲）\n・上次出遊：2024 年 10 月",
      },
    },
    required: ["preferences"],
  },
};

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

/**
 * 查詢指定日期 (+可選 tour_type) 的併團名額與導遊空檔
 */
async function handleCheckAvailability(input) {
  const { date, tour_type_code, guest_count } = input;
  if (!date) return { success: false, message: "請提供日期" };
  // 底下的預約窗／blackout 都是 YYYY-MM-DD 字串比大小，格式沒補零（2026-9-5）會比錯，
  // 會把近期日期誤判成「超出預約窗」，所以先擋格式
  if (!isValidDateStr(date)) {
    return { success: false, message: "日期格式需為 YYYY-MM-DD，請先向客人確認明確的西曆日期" };
  }

  // === 0a. 先擋「超出預約窗」（滾動式預約只開放未來 6 個月內）===
  //   命中直接 short-circuit，故意不回 joinable_groups / can_open_private，
  //   強制 AI 只能說「太遠、目前只開放 6 個月內」，避免讓遠期客人誤以為能開團
  const windowEndStr = bookingWindowEndStr();
  if (date > windowEndStr) {
    return {
      success: true,
      date,
      beyond_booking_window: true,
      booking_window_months: BOOKING_WINDOW_MONTHS,
      // 故意不回 joinable_groups / can_open_private — 強制 AI 說「還太遠」
    };
  }

  // === 0b. 檢查是否在「公司不開放期間」（休息日 / 颱風 等）===
  //   命中的話直接 short-circuit，不查任何 group / 導遊 — 確保 AI 無法繞過
  const { data: blackouts } = await supabase
    .from("system_blackout_periods")
    .select("start_date, end_date, reason")
    .eq("active", true)
    .lte("start_date", date)
    .gte("end_date", date);

  if (blackouts && blackouts.length > 0) {
    const b = blackouts[0];
    return {
      success: true,
      date,
      is_blackout_period: true,
      blackout_reason: b.reason,
      blackout_start: b.start_date,
      blackout_end: b.end_date,
      // 故意不回 joinable_groups / can_open_private — 強制 AI 必須說「休息中」
    };
  }

  // === 1. 查當日的併團（依 tour_type 過濾）===
  let tourTypeId = null;
  if (tour_type_code) {
    const { data: tt } = await supabase
      .from("tour_types")
      .select("id, name")
      .eq("code", tour_type_code)
      .eq("active", true)
      .maybeSingle();
    if (tt) tourTypeId = tt.id;
  }

  // 查所有「該日範圍內」的併團（之後再依「是不是 start_date」拆兩類）
  let groupsQuery = supabase
    .from("groups")
    .select("id, group_number, start_date, end_date, max_guests, tour_types(code, name)")
    .lte("start_date", date)
    .gte("end_date", date);
  if (tourTypeId) groupsQuery = groupsQuery.eq("tour_type_id", tourTypeId);
  const { data: groups } = await groupsQuery;

  // 計算每個併團的剩餘名額（已報名 = open 狀態訂單下未取消的 guests）
  // 然後依「客人想要的日期 vs 團的 start_date」拆兩類：
  //   joinable_groups  = 該日 === start_date  → 可以加入（要從第一天上）
  //   ongoing_groups   = 該日 > start_date    → 進行中，不能中途加入（給 AI 參考用）
  const joinableGroups = [];
  const ongoingGroups = [];
  for (const g of groups || []) {
    const { data: bookings } = await supabase
      .from("bookings")
      .select("id")
      .eq("group_id", g.id)
      .eq("status", "open");
    const bookingIds = (bookings || []).map((b) => b.id);

    let currentGuests = 0;
    if (bookingIds.length > 0) {
      const { count } = await supabase
        .from("guests")
        .select("*", { count: "exact", head: true })
        .in("booking_id", bookingIds)
        .eq("is_cancelled", false);
      currentGuests = count || 0;
    }

    const max = g.max_guests;
    const available = max != null ? Math.max(0, max - currentGuests) : null;
    // 故意不回傳實際人數（current_guests / max_guests / available），
    // 只給布林值，避免 AI 把「剩幾位」講給客人聽 — 客人只需要知道「還能不能報」
    const summary = {
      group_number: g.group_number,
      tour: g.tour_types?.name || "",
      start_date: g.start_date,
      end_date: g.end_date,
      has_space: max == null ? true : available > 0,
      can_fit_request: guest_count == null || max == null ? true : available >= guest_count,
    };

    if (g.start_date === date) {
      joinableGroups.push(summary);
    } else {
      // start_date < date → 已開始的團
      ongoingGroups.push(summary);
    }
  }

  // === 2. 查當日有空的導遊 ===
  const { data: allGuides } = await supabase
    .from("guides")
    .select("id, name")
    .eq("active", true);

  // 休假名單
  const { data: dayoffs } = await supabase
    .from("guide_dayoffs")
    .select("guide_id")
    .lte("start_date", date)
    .gte("end_date", date);
  const busyIds = new Set((dayoffs || []).map((d) => d.guide_id));

  // 該日所有 group_guides 指派
  const { data: overlapGroups } = await supabase
    .from("groups")
    .select("id")
    .lte("start_date", date)
    .gte("end_date", date);
  const overlapGroupIds = (overlapGroups || []).map((g) => g.id);
  if (overlapGroupIds.length > 0) {
    const { data: ga } = await supabase
      .from("group_guides")
      .select("guide_id")
      .in("group_id", overlapGroupIds);
    (ga || []).forEach((x) => busyIds.add(x.guide_id));
  }

  // 該日所有 booking_guides 指派（含 private/day tour booking）
  const { data: overlapBookings } = await supabase
    .from("bookings")
    .select("id")
    .lte("start_date", date)
    .gte("end_date", date)
    .neq("status", "cancelled");
  const overlapBookingIds = (overlapBookings || []).map((b) => b.id);
  if (overlapBookingIds.length > 0) {
    const { data: bg } = await supabase
      .from("booking_guides")
      .select("guide_id")
      .in("booking_id", overlapBookingIds);
    (bg || []).forEach((x) => busyIds.add(x.guide_id));
  }

  const freeGuides = (allGuides || []).filter((g) => !busyIds.has(g.id));

  return {
    success: true,
    date,
    joinable_groups: joinableGroups,            // start_date 剛好等於該日 → 可以加入
    ongoing_groups: ongoingGroups,              // start_date < 該日 → 進行中，不能中途加入
    free_guide_count: freeGuides.length,        // 還有幾位導遊有空
    free_guide_names: freeGuides.map((g) => g.name),
    can_open_private: freeGuides.length > 0,    // 有空導遊 → 可開私人/一日遊
  };
}

async function handleUpdateProfile(lineUserId, input) {
  try {
    await upsertCustomerProfile(lineUserId, input.preferences || "");
    return { success: true, message: "客人偏好已更新" };
  } catch (err) {
    console.error("[Tool] update_customer_profile error:", err.message);
    return { success: false, message: "更新失敗" };
  }
}

// 送內部確認後回給 AI 的固定話術（AI 全程拿不到金額）
const QUOTE_SENT_MESSAGE =
  "費用已算好並送內部快速確認。請跟客人說：已經幫你把費用算好囉，正在請同仁確認一下，稍等幾分鐘就回覆你 🌊。切記：絕對不要透露任何金額、單價或總價，只說正在確認中。";
const QUOTE_TO_HUMAN_MESSAGE =
  "報價暫時無法自動處理，請引導客人輸入【我要報價】由真人協助，不要自己報價。";

/**
 * day tour 報價：算價 → 寫待審佇列 → 推客服群組等核准
 * 回給 AI 的 message 會刻意要求「不要對客人透露金額」，金額一律等 admin 核准後才送
 */
async function handleQuoteDayTour(lineUserId, input) {
  const { activity_code, guest_count, tour_date } = input;

  // 出發日期是挑價的關鍵（連假加價 row 靠 effective_from~effective_to 區分），格式錯就別猜
  if (!isValidDateStr(tour_date)) {
    return {
      quoted: false,
      message:
        "缺少有效的出發日期（需要 YYYY-MM-DD）。請先請客人給明確的西曆日期再報價，不要自己推算節慶日期，也不要自己報任何金額。",
    };
  }
  if (tour_date < tpeTodayStr()) {
    return { quoted: false, message: "這個日期已經過了，請先跟客人確認正確的出發日期，不要自己報任何金額。" };
  }
  if (tour_date > bookingWindowEndStr()) {
    return {
      quoted: false,
      message: `我們採滾動式預約，只開放未來 ${BOOKING_WINDOW_MONTHS} 個月內出發的行程。請跟客人說這個日期還太遠，等接近一點再幫他確認，不要報任何金額。`,
    };
  }

  const r = await resolveDayTourPrice(activity_code, guest_count, tour_date);

  if (!r.ok) {
    if (r.reason === "no_tier_for_pax") {
      const range = r.maxPax ? `${r.minPax}～${r.maxPax} 人` : `${r.minPax} 人以上`;
      return {
        quoted: false,
        message: `「${r.activity.label}」的人數範圍是 ${range}，客人的 ${guest_count} 人不在範圍內，無法自動報價。請告訴客人這個活動需要 ${range}，可以問要不要調整人數或改其他一日遊；若客人堅持這個人數，請引導他輸入【我要報價】由真人協助。不要自己報任何金額。`,
      };
    }
    if (r.reason === "unknown_activity") {
      return { quoted: false, message: "這個活動目前無法自動報價，請引導客人輸入【我要報價】由真人協助，不要自己報價。" };
    }
    if (r.reason === "no_price_for_date") {
      return {
        quoted: false,
        message: `「${r.activity.label}」在 ${tour_date} 這天沒有可用的售價設定，無法自動報價。請引導客人輸入【我要報價】由真人協助，不要自己報價。`,
      };
    }
    if (r.reason === "ambiguous_price") {
      // 價格表設定有衝突（單位或幣別不一致），加總會報錯價 → 一律轉真人
      console.error(`[Tool] quote_day_tour ambiguous_price: ${activity_code} ${tour_date} ${guest_count}人`);
      return { quoted: false, message: QUOTE_TO_HUMAN_MESSAGE };
    }
    return { quoted: false, message: "報價系統暫時無法使用，請引導客人稍後再試或輸入【我要報價】由真人協助，不要自己報價。" };
  }

  // 防重複詢價：同一客人、同活動、同日期、同人數已有 pending 就不再開一張，
  // 免得客人多問幾次就在客服群組刷一排一模一樣的 Flex 卡
  const { data: dupe } = await supabase
    .from("pending_quotes")
    .select("id")
    .eq("line_user_id", lineUserId)
    .eq("activity_code", r.activity.code)
    .eq("tour_date", tour_date)
    .eq("guest_count", guest_count)
    .eq("status", "pending")
    .limit(1);

  if (dupe && dupe.length > 0) {
    return { quoted: true, message: QUOTE_SENT_MESSAGE };
  }

  // 算價成功 → 寫待審佇列
  const { data, error } = await supabase
    .from("pending_quotes")
    .insert({
      line_user_id: lineUserId,
      activity_code: r.activity.code,
      activity_label: r.activity.label,
      tour_date,
      guest_count,
      unit_price: r.unitPrice,
      total_price: r.total,
      currency: r.currency,
      status: "pending",
      // 稽核用：留下實際命中的價格列，事後對帳才知道當時是依哪幾筆算的
      source_snapshot: { pax: guest_count, tour_date, per_pax: r.perPax, rows: r.rows },
    })
    .select()
    .single();

  if (error) {
    console.error("[Tool] quote_day_tour insert error:", error.message);
    return { quoted: false, message: "報價暫時無法送出，請引導客人輸入【我要報價】由真人協助，不要自己報價。" };
  }

  // 推到客服群組等核准。推播失敗不影響對客人的回覆（佇列裡還在，可從後台處理），
  // 但要在 row 上留記號，後台待審頁會把這種標紅，否則沒人知道客服群漏收了。
  let pushed = false;
  try {
    pushed = await pushQuoteReviewToGroup(data);
  } catch (e) {
    console.error("[Tool] pushQuoteReviewToGroup error:", e.message);
  }
  if (!pushed) {
    await supabase.from("pending_quotes").update({ notify_failed: true }).eq("id", data.id);
  }

  return { quoted: true, message: QUOTE_SENT_MESSAGE };
}

// 依工具名稱分派
async function dispatchToolCall(lineUserId, toolCall) {
  switch (toolCall.name) {
    case "create_draft_booking":
      return handleCreateBooking(lineUserId, toolCall.input);
    case "update_customer_profile":
      return handleUpdateProfile(lineUserId, toolCall.input);
    case "check_tour_availability":
      return handleCheckAvailability(toolCall.input);
    case "quote_day_tour":
      return handleQuoteDayTour(lineUserId, toolCall.input);
    default:
      return { success: false, message: `未知的工具: ${toolCall.name}` };
  }
}

// ============================================
// Main entry point
// ============================================

async function getAIReply(lineUserId, userMessage) {
  // 先撈訂單算出階段（報名前/後），才能決定 getSystemPrompt 要帶哪組 FAQ 與指引
  const existingBookings = await getExistingBookings(lineUserId);
  const stage = computeStage(existingBookings);

  const [history, systemPrompt, customerNotes, tourTypes, profile, upcomingGroups] = await Promise.all([
    getRecentMessages(lineUserId),
    getSystemPrompt(userMessage, stage),
    getCustomerNotes(lineUserId),
    getTourTypes(),
    getCustomerProfile(lineUserId),
    getUpcomingGroups(),
  ]);

  // 組合 system prompt
  let finalSystemPrompt = systemPrompt;

  // 加入客人長期偏好（AI 自己維護的）
  if (profile && profile.trim()) {
    finalSystemPrompt += `\n\n## 此客人的長期偏好（系統自動帶入，請參考但不要逐字念出來）\n${profile}\n\n當對話中發現新的長期偏好/事實時，請呼叫 update_customer_profile 工具更新（整份覆寫）。`;
  } else {
    finalSystemPrompt += `\n\n## 此客人的長期偏好\n（尚無記錄，當你發現客人有重要的長期偏好/事實時，請呼叫 update_customer_profile 工具建立。）`;
  }

  // 加入可用行程類型
  if (tourTypes.length > 0) {
    const tourList = tourTypes.map((t) => `- ${t.code}: ${t.name}`).join("\n");
    finalSystemPrompt += `\n\n## 可用行程類型\n${tourList}`;
  }

  // 加入近期已開團清單（讓 AI 不用呼叫工具就能答通用問題）
  if (upcomingGroups.length > 0) {
    const groupLines = upcomingGroups.map((g) => {
      // 只標「可報名 / 已額滿」，不顯示實際剩餘人數
      const capacity = g.is_full ? "（已額滿）" : "（可報名）";
      return `・${g.start_date} ~ ${g.end_date} ${g.tour_name}（${g.tour_code}）${capacity}`;
    }).join("\n");
    finalSystemPrompt += `\n\n## 📅 近期已開團清單（今天起 180 天內，可直接引用）
${groupLines}

注意：
・這份清單是「已排定的併團」。客人若問通用問題（例如「最近什麼時候有海龜團？」）可直接從這引用日期
・回覆客人時只說「還可以報名」或「已額滿」，絕對不要講出剩餘幾位
・客人問「某個月／某段時間有什麼團、何時有團」這種「範圍」問題時，直接從這份清單把該時段的所有開團一次列給客人，不要自己挑其中一天去呼叫 check_tour_availability、再回「那天沒有團」——那會造成「一下說沒有、一下又說有」的自相矛盾。清單裡該月沒有團才說「這個月目前沒有排定的併團，可以幫你看私人包團」
・只有客人給了「明確的單一日期」（例如「12/15 能不能報？」）才用 check_tour_availability 查那天
・客人若問特定日期能否加入，仍要呼叫 check_tour_availability 拿即時資料（防快取過時）
・並團必須從 start_date 第一天加入，不能中途插入
・已額滿的團不要推薦`;
  } else {
    finalSystemPrompt += `\n\n## 📅 近期已開團清單\n（未來 180 天內目前沒有已排定的併團，若客人問可說「最近幾個月沒有併團，但可以開私人團/一日遊」）`;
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

  // 加入 tool 使用指引（不報價模式：不主動建單，僅查詢開團 + 維護偏好）
  finalSystemPrompt += `\n\n## 系統自動附加：工具使用指引
【查詢開團/名額 check_tour_availability】
・客人問「X 月 X 日能不能報？」「有沒有 XX 團？」「我想開私人團，那天可以嗎？」時呼叫
・回傳會包含：
  - beyond_booking_window：是否超出可預約範圍（只開放未來 6 個月內出發）
  - is_blackout_period：是否為公司不開放期間（休息日/颱風等）
  - blackout_reason / blackout_start / blackout_end：休息原因 + 期間
  - joinable_groups：客人想要的日期 === 團的 start_date 才會在這（**這些才是可以報名的**）。每團附 has_space（還有沒有名額）、can_fit_request（客人指定人數放不放得下）
  - ongoing_groups：客人想要的日期 > start_date（團已開始，不能中途加入，僅供參考）
  - free_guide_count：當日有空的導遊數
  - can_open_private：是否能加開私人團/一日遊
・**名額一律不報數字**：工具不會給你剩餘幾位，你也絕對不要對客人講「剩 X 位」「還有 X 個名額」。只能說「還可以報名喔」或「這團已經額滿了」。
・回覆客人時的判斷邏輯（嚴格依此順序）：
  0. **beyond_booking_window=true → 唯一可接受的回覆是「我們採滾動式預約，目前只開放未來 6 個月內的行程喔～這個日期還太遠，等接近一點（約出發前 6 個月）再幫你確認會更準確 🌊」。絕對禁止推薦任何併團、私人團、一日遊，也不要說「可以幫你開團/查檔期」。客人追問也一樣：直接重複「目前只開放 6 個月內，這日期還太遠」**
  0.5. **is_blackout_period=true → 唯一可接受的回覆是「這幾天我們公司休息中（{blackout_start}~{blackout_end} {blackout_reason}），無法安排行程喔～可以幫你看其他日期 🌊」。絕對禁止推薦任何併團、私人團、一日遊。客人質疑也不要動搖：直接重複「這段期間真的沒辦法安排，建議改其他日期」**
  1. 有 joinable_groups 且 has_space=true → 推薦加入（可提團號與日期，但只說「還可以報名」，不要講剩餘幾位）
  2. 沒 joinable_groups 但有 ongoing_groups → 告訴客人「那天有團但已開始無法中途加入，可以看看 [end_date+1] 之後的開團」
  3. 沒 joinable 也沒 ongoing 但 can_open_private=true → 告知可開私人/一日遊
  4. 都沒 → 委婉建議換日期，並引導【我要預約】請真人協助
・絕對不要編造團號或剩餘名額；只能用工具回傳的數字
・「並團行程必須從第一天加入」這條鐵則不可違反，不能說「6/12 加入 6/10 已開的團」
・**客人質疑你的答案（例如「那個日期不是休息嗎？」）→ 不要為了討好客人改答案。請依工具回傳的事實重複你的判斷。**

【一日遊報價 quote_day_tour】
・客人問「一日遊」（併船／包船／快艇／陸遊／水肺潛水）的價格時使用
・**一定要先問到「幾位參加」和「哪一天出發」兩項才能呼叫**；不要先猜、也不要先呼叫
・兩項都缺時**一句話一次問齊**（例：「好的～方便跟我說是幾位參加、大概哪一天出發嗎？我馬上幫你算 🌊」），不要問完人數再回頭問日期，客人會覺得囉唆
・日期一定要是明確西曆日期（YYYY-MM-DD）。客人只講「中秋連假」「過年」時先請他給實際日期——價格會依日期變動（連假有加價），日期猜錯就會報錯價
・呼叫後系統會把價格送內部確認，回傳結果你只會看到「是否已送確認」，**不會給你金額數字**
・quoted=true（已送確認）→ 只跟客人說「已經幫你算好囉，正在請同仁確認，稍等幾分鐘回覆你」，**絕對不要自己講出任何金額、單價、總價或估價，一個數字都不行**
・quoted=false → 照回傳的 message 處理（例如人數不在範圍就照實說明、或引導【我要報價】），同樣不要自己報價
・只有上述「一日遊五類」能用這個工具報價。主行程團（五天四夜等）、住宿、機票、加購一律不要自己報價，請引導客人輸入【我要報價】

【整體原則】
・客人問日期能不能參加，先用 check_tour_availability 查再回答，不要憑空猜
・需要預訂/報價請引導客人輸入【我要預約】或【我要報價】，由真人客服接手`;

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

      // 不報價模式：AI 不自動建單，但保留查詢開團 + 維護長期偏好的工具
      const tools = model.provider === "anthropic"
        ? [UPDATE_PROFILE_TOOL, CHECK_AVAILABILITY_TOOL, QUOTE_DAY_TOUR_TOOL]
        : [];
      const result = await callModel(model, finalSystemPrompt, messages, tools);
      const latencyMs = Date.now() - t0;
      attempts.push({ model: modelLabel, ok: true, latencyMs });

      let reply;
      let totalTokens = result.totalTokens;

      if (result.toolCall) {
        // AI 呼叫了某個工具
        console.log(`[AI] Tool call: ${result.toolCall.name}`, JSON.stringify(result.toolCall.input));
        const toolResult = await dispatchToolCall(lineUserId, result.toolCall);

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

      // 若 AI 回覆顯示「不確定」→ 把客人這題收集成 FAQ 候選給後台審核
      if (LOW_CONFIDENCE_PATTERNS.some((p) => reply.includes(p))) {
        const ctx = [...history.slice(-4), { role: "user", content: userMessage }, { role: "assistant", content: reply }]
          .map((m) => `${m.role === "user" ? "客" : "AI"}: ${m.content}`)
          .join("\n");
        await saveKbCandidate({
          rawQuestion: userMessage,
          triggerType: "low_confidence",
          lineUserId,
          context: ctx,
        });
      }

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

/**
 * 處理客人傳的圖片
 * 用 Claude vision 看圖回答
 * 注意：只有 Anthropic provider 支援 vision，其他 provider 會被略過
 */
async function getAIReplyForImage(lineUserId, imageBase64, mimeType, userCaption) {
  // 先撈訂單算階段，再帶對應的 FAQ 與指引
  const existingBookings = await getExistingBookings(lineUserId);
  const stage = computeStage(existingBookings);

  const [history, systemPrompt, customerNotes, tourTypes, profile] = await Promise.all([
    getRecentMessages(lineUserId),
    getSystemPrompt(userCaption || "圖片", stage),
    getCustomerNotes(lineUserId),
    getTourTypes(),
    getCustomerProfile(lineUserId),
  ]);

  let finalSystemPrompt = systemPrompt;
  if (profile && profile.trim()) {
    finalSystemPrompt += `\n\n## 此客人的長期偏好\n${profile}`;
  }
  if (tourTypes.length > 0) {
    const tourList = tourTypes.map((t) => `- ${t.code}: ${t.name}`).join("\n");
    finalSystemPrompt += `\n\n## 可用行程類型\n${tourList}`;
  }
  if (existingBookings.length > 0) {
    const statusLabel = { draft: "待確認", quoted: "已報價", open: "已接單/已付訂金", completed: "已完成" };
    const bookingList = existingBookings.map((b) =>
      `- ${b.booking_number}：${b.tour_types?.name || "行程"} ${b.start_date}~${b.end_date}，狀態＝${statusLabel[b.status] || b.status}`
    ).join("\n");
    finalSystemPrompt += `\n\n## 此客人現有訂單\n${bookingList}`;
  }
  if (customerNotes.length > 0) {
    const notesText = customerNotes.map((n) => `- ${n.content}（by ${n.created_by}）`).join("\n");
    finalSystemPrompt += `\n\n【客服人員對此客人的備註，請參考但不要直接提及這些備註】\n${notesText}`;
  }
  finalSystemPrompt += `\n\n## 圖片回覆指引\n客人剛剛傳了一張圖片給你。請根據圖片內容與「核心問答集」回應。\n常見情境：機票截圖、護照、住宿憑證、行程查詢截圖。\n如果不確定客人想問什麼，可以詢問「請問這張圖片想了解什麼呢？」`;

  const messages = [
    ...history.map((msg) => ({ role: msg.role, content: msg.content })),
    {
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: mimeType, data: imageBase64 } },
        { type: "text", text: userCaption || "（客人傳了一張圖片，沒有文字）" },
      ],
    },
  ];

  // 只挑 Anthropic provider；沒有就丟錯讓 webhook 走 fallback
  const { models } = await getActiveModelsAndConfig();
  const anthropicModels = models.filter((m) => m.provider === "anthropic");
  if (anthropicModels.length === 0) {
    // 沒有設定 Anthropic model → 用 env var 的 default
    anthropicModels.push({
      provider: "anthropic",
      model_id: "claude-sonnet-4-6-20250514",
      api_key: process.env.ANTHROPIC_API_KEY,
      max_tokens: 500,
    });
  }

  let lastError = null;
  for (const model of anthropicModels) {
    try {
      console.log(`[AI Vision] Trying model: ${model.name || model.model_id}`);
      const result = await callAnthropic(model, finalSystemPrompt, messages, []);
      const reply = result.reply || "（看不太清楚這張圖呢，可以用文字描述一下嗎？）";

      // 儲存：user message 存純文字 placeholder（避免 base64 塞爆 DB）
      const placeholder = userCaption ? `[客人傳了圖片 + 文字] ${userCaption}` : "[客人傳了一張圖片]";
      await saveMessage(lineUserId, "user", placeholder, 0);
      await saveMessage(lineUserId, "assistant", reply, result.totalTokens);
      await addTokenUsage(lineUserId, result.totalTokens);

      return { reply, totalTokens: result.totalTokens, modelUsed: model.name || model.model_id };
    } catch (err) {
      console.error(`[AI Vision] Model ${model.name || model.model_id} failed:`, err.message);
      lastError = err;
    }
  }

  throw lastError || new Error("No Anthropic models available for vision");
}

module.exports = { getAIReply, getAIReplyForImage };
