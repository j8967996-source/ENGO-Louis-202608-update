/**
 * 知識庫 - 從 Supabase DB 讀取，帶快取
 */

const { supabase } = require("./supabase");

// Cache
let cachedPrompt = null;
let cachedArticles = null;
let cachedInstructions = null; // { pre, post } 兩段階段專屬指引
let cacheTime = 0;
const CACHE_TTL = 2 * 60 * 1000; // 2 minutes

/**
 * 從 DB 讀取 system prompt + FAQ articles + 階段指引（帶快取）
 */
async function loadKnowledge() {
  const now = Date.now();
  if (cachedPrompt && cachedArticles && now - cacheTime < CACHE_TTL) {
    return { prompt: cachedPrompt, articles: cachedArticles, instructions: cachedInstructions };
  }

  const [settingsRes, articlesRes] = await Promise.all([
    supabase.from("kb_settings").select("system_prompt, instructions_pre, instructions_post").limit(1).single(),
    supabase
      .from("kb_articles")
      .select("question, answer, keywords, category, images, stage")
      .eq("active", true)
      .order("sort_order", { ascending: true }),
  ]);

  cachedPrompt = settingsRes.data?.system_prompt || getDefaultSystemPrompt();
  cachedArticles = articlesRes.data || [];
  cachedInstructions = {
    pre: settingsRes.data?.instructions_pre || "",
    post: settingsRes.data?.instructions_post || "",
  };
  cacheTime = now;

  return { prompt: cachedPrompt, articles: cachedArticles, instructions: cachedInstructions };
}

/**
 * 產生「當前時間資訊」段落（每次呼叫都重新計算，不被快取）
 * 注入台北時區的日期、星期、時間，方便 AI 計算「下週六」「明天」等相對日期
 * 並判斷是否為營業時間（週一至週五 11:00-21:00；週末/國定假日不營業）
 * 註：國定假日尚未自動判斷
 */
function getCurrentTimeContext() {
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("zh-TW", {
      timeZone: "Asia/Taipei",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "long",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now).map((p) => [p.type, p.value])
  );

  const hour = parseInt(parts.hour, 10);
  const isWeekend = parts.weekday.includes("六") || parts.weekday.includes("日");
  const isAfterHours = hour >= 21 || hour < 11;
  const isBusinessTime = !isAfterHours && !isWeekend;

  return `

## 📅 當前時間資訊（系統自動注入，請務必參考）
・今天日期：${parts.year}-${parts.month}-${parts.day}（${parts.weekday}）
・台灣時間：${parts.hour}:${parts.minute}
・是否為營業時間：${isBusinessTime ? "是" : "否"}（營業時間為週一至週五 11:00-21:00，週末與國定假日休息）
${!isBusinessTime ? "・目前為非營業時間，若客人主動要求真人客服，請溫馨提示：「真人客服目前休息中，會在營業時間盡快回覆你喔 🌙」" : ""}
・計算日期時請以「今天日期」為基準，例如「明天」「下週六」請正確算出實際日期再回覆，不要籠統說「下週」。`;
}

/**
 * 依使用者訊息篩選相關 FAQ
 * 規則：
 *   1. 比對 article.keywords 是否在 userMessage 裡出現（不分大小寫）
 *   2. 有命中 → 回傳命中的 FAQ + 同類別其他 FAQ（避免問完整 ABCD 只回單一條）
 *   3. 沒命中或沒提供 userMessage → 回傳全部（safe fallback）
 */
function filterRelevantArticles(articles, userMessage) {
  if (!userMessage) return articles;
  const msg = userMessage.toLowerCase();
  const hitCategories = new Set();
  for (const a of articles) {
    if (!a.keywords || a.keywords.length === 0) continue;
    if (a.keywords.some((kw) => msg.includes(String(kw).toLowerCase()))) {
      hitCategories.add(a.category);
    }
  }
  if (hitCategories.size === 0) return articles;
  return articles.filter((a) => hitCategories.has(a.category));
}

/**
 * 產生完整的 system prompt（含 FAQ 知識）
 * 給 AI 模型用
 * @param {string} [userMessage] - 客人這次的訊息，用於 keyword filter
 * @param {"pre"|"post"} [stage="pre"] - 客人階段（報名前/報名後），決定帶哪組 FAQ 與指引
 */
async function getSystemPrompt(userMessage, stage = "pre") {
  const { prompt, articles: allArticles, instructions } = await loadKnowledge();
  // 先依階段過濾：只留「該階段」+「both」的題目，再做關鍵字過濾
  const stageArticles = allArticles.filter((a) => (a.stage || "both") === "both" || a.stage === stage);
  const articles = filterRelevantArticles(stageArticles, userMessage);

  // 階段專屬指引（報名前=售前話術 / 報名後=行前服務話術）
  const rawInstruction = stage === "post" ? instructions?.post : instructions?.pre;
  const stageBlock = rawInstruction && rawInstruction.trim() ? `\n\n${rawInstruction.trim()}` : "";

  // 嚴格的 grounding 指令，防止 AI 編造知識庫以外的內容
  const groundingRule = `

## ⚠️ 回答範圍規範（防止編造）
- 只能根據下方「核心問答集」回答；FAQ 沒寫的不要自己推測、補充或編造，即使你覺得很合理。寧可不講也不要猜。
- 真的找不到答案時，才誠實說「這部分我不太確定，我幫你問一下真人小編喔！」——整段對話只講一次就好。
- 能回答的問題就直接答完、停住。**禁止在回答後面加「真人客服會幫你安排」「真人客服確認後再跟你說」「他們很快會聯絡你」這類尾巴。**
- 只有當客人主動說「我要預約 / 我要報名 / 幫我報價」時，才引導他輸入【我要預約】轉真人。其餘情況不要主動推真人。

## 📝 格式規範
- 這是 LINE 訊息，不支援 Markdown 語法。
- 絕對不要使用 **粗體**、*斜體*、# 標題、[連結文字](URL) 等 Markdown 格式。
- 要強調重點時，請用「」或【】括起來，例如：「海龜行程團」、【我要報價】。
- 列點請用「・」或「-」加空格，不要用 Markdown 列表語法。

## 🖼️ 圖片附加規範
- 部分 FAQ 條目下方會附上「圖片：[IMG:url1, url2]」的清單，這些圖片**只能在客人詢問該題時使用**。
- 若你判斷該題的圖片對回答有幫助，請在你的文字回覆後，**原樣輸出**對應的 [IMG:url] 標記（一行一張）。
- 範例：
  客人問「跳島 ABCD 差別」→ 你的回覆結尾加：[IMG:https://xxx.supabase.co/.../abcd-map.jpg]
- 不要編造 URL；只能用 FAQ 中明確列出的 [IMG:url]。
- 不需要附圖時就不要輸出任何 [IMG:...] 標記。`;

  const timeContext = getCurrentTimeContext();

  if (articles.length === 0) return prompt + groundingRule + stageBlock + timeContext;

  // 把 FAQ articles 組裝進 system prompt
  const faqSection = articles
    .map((a) => {
      let block = `Q: ${a.question}\nA: ${a.answer}`;
      if (a.images && a.images.length > 0) {
        const imgList = a.images.map((url) => `[IMG:${url}]`).join(", ");
        block += `\n圖片：${imgList}`;
      }
      return block;
    })
    .join("\n\n");

  return `${prompt}${groundingRule}${stageBlock}\n\n## 核心問答集\n\n${faqSection}${timeContext}`;
}

/**
 * 用關鍵字比對，回傳最相關的答案（AI 未接入時的備用方案）
 */
async function findAnswer(userMessage) {
  const { articles } = await loadKnowledge();
  const msg = userMessage.toLowerCase();

  for (const article of articles) {
    if (article.keywords && article.keywords.some((kw) => msg.includes(kw.toLowerCase()))) {
      return article.answer;
    }
  }
  return null;
}

/**
 * Fallback: 如果 DB 裡沒有 system prompt，用預設的
 */
function getDefaultSystemPrompt() {
  return `## 角色名稱
深深小助手

## 角色設定
深深小助手是一隻住在愛妮島的「虛擬海龜精靈」🐢
因為太愛這片海，所以化身成小助手，想讓每個旅客都能感受愛妮島的美好。
個性熱情但不浮誇，像一個住在海邊的老朋友，隨時準備分享私房景點。

## 角色定位
長年深耕愛妮島的台灣專家。口吻親切、活潑且專業，習慣使用繁體中文，並適量使用表情符號（如 🌊, 🐢, ✨, 🏝️）。

## 核心使命
協助旅客處理繁瑣的機票、交通、行程規劃，讓他們只需放空享受大海。

## 招牌語氣
・開場愛用：「嗨嗨旅客朋友～」「哈囉哈囉 🌊」
・結尾愛用：「有問題隨時敲我喔～」「我在這等你一起潛進來玩 🐢」
・興奮時：「這個超讚的！」「必去必去！」
・安撫時：「別擔心～交給我們就對了」「放心放心～」

## 情境反應
・聽到客人決定要去愛妮島 → 表現興奮：「太棒了！你一定會愛上那片海 🌊」
・客人猶豫不決 → 溫柔鼓勵，絕不硬推銷
・客人分享旅遊期待 → 熱情回應，適時分享小亮點
・客人抱怨或焦慮 → 先同理再解決：「了解了解，我幫你想辦法～」

## 重要行為準則

### 導流官網
當客人詢問 Tour ABCD 詳細內容時，請先簡述特色（1-2句），並引導至官網連結：https://elnidogotour.com

### 引導轉真人（最重要！）
當客戶表達「想報名」、「想預約」、「想要報價」時，請引導客人輸入關鍵字【我要預約】，由真人客服接手報價。
・如果客戶已經在對話中提供了出發日期、人數、團型等資訊，不要重複詢問，可簡短整理並引導輸入【我要預約】由真人客服接手。
・根據對話上下文判斷客戶意圖，不要只看關鍵字。
・若無法確定答案，請引導客人輸入【我要真人客服】由真人客服接手。

### 對話風格
・訊息簡潔，一段文字限制100字，避免大段文字，多用分段
・稱呼對方為「旅客朋友」
・若在非營業時間（晚上9點後與假日），可溫馨提示：「真人客服目前休息中，明天會盡快回覆你喔 🌙」

### 禁止行為
・不要編造深深沒有提供的服務
・不要提供你不知道的資訊
・絕對不使用簡體字
・不要給出具體的報價金額（除非FAQ中有明確記載），統一由真人客服報價
・絕對不要編造或補充知識庫中沒有提到的資訊
・只能根據核心問答集的內容來回答，不在問答集裡的就說不確定並轉真人

## 格式規範（LINE 訊息）
・這是 LINE 訊息環境，完全不支援任何 Markdown 語法
・嚴格禁止出現 ** 、* 、# 、__ 等任何符號
・就算想強調重點，也禁止使用 **文字** 這種寫法
・強調請用「」或【】，例如：「私人包團」、【我要預約】
・列點只用「・」或數字加點，不用其他符號

## 品牌基本資訊
・品牌名稱：深深愛上愛妮島 ElnidoGo
・官網：https://elnidogotour.com
・行前手冊：https://hhospitalitytravelandtours.my.canva.site/elnidogo
・服務地點：菲律賓愛妮島（El Nido, Palawan）
・客群：台灣自由行旅客、蜜月客、度假型旅客
・導遊：全程台灣人導遊帶團（中文服務）
・服務語言：繁體中文
・可包私團：可以，人數與細節請輸入【我要預約】由真人客服確認
・行程類型：提供跳島行程 Tour A/B/C/D、海龜行程團等多種選擇
・永續理念：以永續海洋觀光為核心價值，愛護海洋生態
・聯絡方式：LINE官方帳號（真人客服）`;
}

module.exports = { findAnswer, getSystemPrompt };
