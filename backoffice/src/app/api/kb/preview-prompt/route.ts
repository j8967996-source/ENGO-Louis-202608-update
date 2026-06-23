import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

/**
 * Prompt Preview — 模擬實際 AI 收到的 system prompt 長相
 * 把各個來源的段落分別印出來，方便看哪段重複、哪段亂、哪段可刪
 *
 * 注意：實際 webhook 在 server-side 組裝（lib/hotel-knowledge.js + lib/ai-service.js）。
 * 這裡為了讓後台不用呼叫 LINE 後端，把組裝邏輯複製一份過來。
 * 若 lib/ 改動，這支也要跟著改。
 */

// 與 lib/hotel-knowledge.js 同一份 grounding rule
const GROUNDING_RULE = `

## ⚠️ 回答範圍規範（防止編造）
- 只能根據下方「核心問答集」回答；FAQ 沒寫的不要自己推測、補充或編造，即使你覺得很合理。寧可不講也不要猜。
- 真的找不到答案時，才誠實說「這部分我不太確定，我幫你問一下真人小編喔！」——整段對話只講一次就好。
- 能回答的問題就直接答完、停住。禁止在回答後面加「真人客服會幫你安排」「真人客服確認後再跟你說」「他們很快會聯絡你」這類尾巴。
- 只有當客人主動說「我要預約 / 我要報名 / 幫我報價」時，才引導他輸入【我要預約】轉真人。其餘情況不要主動推真人。

## 📝 格式規範
- 這是 LINE 訊息，不支援 Markdown 語法。
- 絕對不要使用 **粗體**、*斜體*、# 標題、[連結文字](URL) 等 Markdown 格式。
- 要強調重點時，請用「」或【】括起來，例如：「海龜行程團」、【我要報價】。
- 列點請用「・」或「-」加空格，不要用 Markdown 列表語法。

## 🖼️ 圖片附加規範
- 部分 FAQ 條目下方會附上「圖片：[IMG:url1, url2]」的清單，這些圖片**只能在客人詢問該題時使用**。
- 若你判斷該題的圖片對回答有幫助，請在你的文字回覆後，**原樣輸出**對應的 [IMG:url] 標記（一行一張）。
- 不要編造 URL；只能用 FAQ 中明確列出的 [IMG:url]。
- 不需要附圖時就不要輸出任何 [IMG:...] 標記。`;

function getCurrentTimeContext(): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("zh-TW", {
      timeZone: "Asia/Taipei",
      year: "numeric", month: "2-digit", day: "2-digit",
      weekday: "long", hour: "2-digit", minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date()).map((p) => [p.type, p.value])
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

// 與 lib/hotel-knowledge.js 同一份 filter
// 全部 FAQ 都帶給 AI (53 條 token 量很小)。
// 之前用「關鍵字命中→只留該分類」會漏掉同義詞 / 誤排除其他分類的條目
// (例如問「取消退款」卻命中健康類關鍵字, 把退款類整個排除), 導致 FAQ 明明有寫卻轉真人。
function filterRelevantArticles(articles: any[], _userMessage?: string): any[] {
  return articles;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const userMessage: string | undefined = body.userMessage;
    // 預覽要模擬哪個階段（報名前/後）；預設報名前
    const stage: "pre" | "post" = body.stage === "post" ? "post" : "pre";

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    // 可查詢範圍：今天起往後 7 個整月（到該月月底）。與 lib/ai-service.js 一致。
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const futureDate = new Date(now.getFullYear(), now.getMonth() + 7 + 1, 0);
    const futureStr = futureDate.toISOString().slice(0, 10);

    const [settingsRes, articlesRes, tourTypesRes, groupsRes] = await Promise.all([
      supabase.from("kb_settings").select("system_prompt, instructions_pre, instructions_post").limit(1).single(),
      supabase.from("kb_articles").select("question, answer, keywords, category, images, stage").eq("active", true).order("sort_order"),
      supabase.from("tour_types").select("code, name").eq("active", true).order("code"),
      supabase
        .from("groups")
        .select("id, group_number, start_date, end_date, max_guests, tour_types(code, name)")
        .gte("start_date", todayStr)
        .lte("start_date", futureStr)
        .order("start_date", { ascending: true }),
    ]);

    const dbPrompt: string = settingsRes.data?.system_prompt || "";
    const stageInstruction: string =
      (stage === "post" ? settingsRes.data?.instructions_post : settingsRes.data?.instructions_pre) || "";
    const allArticles = articlesRes.data || [];
    // 先依階段過濾（只留該階段 + both），再做 keyword filter — 與 lib/hotel-knowledge.js 一致
    const stageArticles = allArticles.filter((a: any) => (a.stage || "both") === "both" || a.stage === stage);
    const filteredArticles = filterRelevantArticles(stageArticles, userMessage);
    const tourTypes = tourTypesRes.data || [];

    // === 組裝各 section ===
    const sections: { title: string; source: string; content: string }[] = [];

    sections.push({
      title: "1. DB 中的 System Prompt（你在後台寫的）",
      source: "kb_settings.system_prompt",
      content: dbPrompt,
    });

    sections.push({
      title: "2. Grounding Rule（程式自動加，寫死在 lib/hotel-knowledge.js）",
      source: "code (hardcoded)",
      content: GROUNDING_RULE.trim(),
    });

    sections.push({
      title: `2.5 階段指引（目前預覽：${stage === "post" ? "報名後" : "報名前"}）`,
      source: `kb_settings.instructions_${stage}`,
      content: stageInstruction.trim() || "（此階段未填指引，不會附加任何內容）",
    });

    const faqSection = filteredArticles
      .map((a) => {
        let block = `Q: ${a.question}\nA: ${a.answer}`;
        if (a.images && a.images.length > 0) {
          const imgList = a.images.map((url: string) => `[IMG:${url}]`).join(", ");
          block += `\n圖片：${imgList}`;
        }
        return block;
      })
      .join("\n\n");

    sections.push({
      title: `3. 核心問答集（依「${stage === "post" ? "報名後" : "報名前"}」階段${userMessage ? ` + keyword "${userMessage}"` : ""}篩選）`,
      source: `kb_articles 共 ${allArticles.length} 條，${stage} 階段可見 ${stageArticles.length} 條，最終 ${filteredArticles.length} 條`,
      content: filteredArticles.length > 0 ? `## 核心問答集\n\n${faqSection}` : "（篩選後 0 條）",
    });

    sections.push({
      title: "4. 當前時間資訊（程式自動算，每次呼叫即時更新）",
      source: "code (Asia/Taipei)",
      content: getCurrentTimeContext().trim(),
    });

    if (tourTypes.length > 0) {
      const tourList = tourTypes.map((t) => `- ${t.code}: ${t.name}`).join("\n");
      sections.push({
        title: "5. 可用行程類型",
        source: "tour_types",
        content: `## 可用行程類型\n${tourList}`,
      });
    }

    // 近期開團清單（180 天內）+ 計算每團剩餘名額
    const upcomingGroupsRaw = groupsRes.data || [];
    const upcomingFormatted: string[] = [];
    for (const g of upcomingGroupsRaw) {
      const { data: bks } = await supabase
        .from("bookings")
        .select("id")
        .eq("group_id", g.id)
        .eq("status", "open");
      const bookingIds = (bks || []).map((b) => b.id);
      let cur = 0;
      if (bookingIds.length > 0) {
        const { count } = await supabase
          .from("guests")
          .select("*", { count: "exact", head: true })
          .in("booking_id", bookingIds)
          .eq("is_cancelled", false);
        cur = count || 0;
      }
      const max = g.max_guests;
      const tt = (g as any).tour_types;
      const tourName = tt?.name || "";
      const tourCode = tt?.code || "";
      // 只標可報名/已額滿，不顯示實際剩餘人數（與 lib/ai-service.js 一致）
      const cap = (max != null && cur >= max) ? "（已額滿）" : "（可報名）";
      upcomingFormatted.push(`・${g.start_date} ~ ${g.end_date} ${tourName}（${tourCode}）${cap}`);
    }

    sections.push({
      title: `5.5 近期已開團清單（今天起 7 個月內，共 ${upcomingGroupsRaw.length} 團）`,
      source: "groups",
      content: upcomingGroupsRaw.length > 0
        ? `## 📅 近期已開團清單（今天起 7 個月內，可直接引用）\n${upcomingFormatted.join("\n")}\n\n注意：\n・這份清單是「已排定的併團」。客人若問通用問題可直接從這引用日期\n・回覆客人時只說「還可以報名」或「已額滿」，絕對不要講出剩餘幾位\n・客人若問特定日期能否加入，仍要呼叫 check_tour_availability 拿即時資料\n・並團必須從 start_date 第一天加入，不能中途插入\n・已額滿的團不要推薦`
        : `## 📅 近期已開團清單\n（未來 7 個月內目前沒有已排定的併團）`,
    });

    sections.push({
      title: "6. 此客人現有訂單（會根據實際對話客人動態帶入）",
      source: "bookings (per-customer)",
      content: "（實際對話會帶入該客人未取消的最近 5 筆訂單；preview 看不到）",
    });

    sections.push({
      title: "7. 客人長期偏好（每位客人不同）",
      source: "customer_profiles (per-customer)",
      content: "（實際對話會帶入該客人的 preferences；preview 看不到）",
    });

    sections.push({
      title: "8. 工具使用指引（程式自動加，寫死在 lib/ai-service.js）",
      source: "code (hardcoded)",
      content: `## 系統自動附加：訂單工具使用指引
【建立新訂單 create_draft_booking】
・預訂資訊蒐集完整（行程類型、日期、人數、代表人姓名）且客人沒有相同行程的現有訂單時使用
・tour_type_code 必須是上方「可用行程類型」中的代碼
・建立成功後，告訴客人已收到需求，團隊會儘快確認報價

【查詢開團/名額 check_tour_availability】
・客人問「X 月 X 日能不能報？」「有沒有 XX 團？」「我想開私人團，那天可以嗎？」時呼叫
・回傳：
  - joinable_groups：start_date 剛好 === 客人想要的日期（可加入），附 has_space / can_fit_request 布林值
  - ongoing_groups：start_date < 客人想要的日期（已開始，不能中途加入，僅供參考）
  - free_guide_count、can_open_private
・名額一律不報數字：只說「還可以報名」或「已額滿」，絕對不要講剩餘幾位
・依序判斷：
  1. 有 joinable_groups 且 has_space=true → 推薦加入（不講剩餘人數）
  2. 沒 joinable 但有 ongoing → 告知「那天有團但已開始無法加入，建議看之後開團」
  3. 沒 joinable 沒 ongoing 但 can_open_private → 告知可開私人/一日遊
  4. 都沒 → 委婉建議換日期
・並團行程必須從第一天加入，禁止說「6/12 加入 6/10 已開的團」

【整體原則】
・客人問日期能不能參加，先用 check_tour_availability 查再回答，不要憑空猜`,
    });

    sections.push({
      title: "9. 客服備註（每位客人不同）",
      source: "customer_notes (per-customer)",
      content: "（實際對話會帶入該客人最新 10 筆客服備註；preview 看不到）",
    });

    // === 組合成單一字串 ===
    const fullPrompt = sections.map((s) => s.content).filter(Boolean).join("\n\n");
    const totalChars = fullPrompt.length;

    return NextResponse.json({
      sections,
      fullPrompt,
      stats: {
        totalChars,
        totalArticles: allArticles.length,
        filteredArticles: filteredArticles.length,
        sections: sections.length,
      },
    });
  } catch (err: any) {
    console.error("[kb/preview-prompt] error:", err);
    return NextResponse.json({ error: err?.message || "Internal error" }, { status: 500 });
  }
}
