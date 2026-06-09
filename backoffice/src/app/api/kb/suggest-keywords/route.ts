import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

/**
 * 用 Claude 從 FAQ 的 question + answer 自動提取 keywords
 *   AI 客服比對邏輯：客人訊息 .includes(keyword) 命中 → 套這條 FAQ
 *   所以 keywords 要短、要是客人實際口語/常打的字
 */
export async function POST(req: NextRequest) {
  try {
    const { question, answer, category } = await req.json();
    if (!question || !answer) {
      return NextResponse.json({ error: "缺少 question 或 answer" }, { status: 400 });
    }

    // 從 ai_models 撈第一個 active 的 anthropic model
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
    const { data: model } = await supabase
      .from("ai_models")
      .select("model_id, api_key")
      .eq("provider", "anthropic")
      .eq("active", true)
      .order("weight", { ascending: false })
      .limit(1)
      .single();

    if (!model?.api_key) {
      return NextResponse.json({ error: "沒設定 active 的 Anthropic 模型" }, { status: 500 });
    }

    const prompt = `你是「深深愛上愛妮島」LINE AI 客服的關鍵字提取助手。

我會給你一條 FAQ。請提取客人在 LINE 上實際打字時最可能用到的「關鍵字」，AI 會用 customerMessage.includes(keyword) 比對。

規則：
1. keywords 要簡短（1-4 字），用客人**口語/搜尋詞**，不要正式術語
2. 同時包含中文 + 英文常見講法（例如「機票」+「flight」、「Tour A」+「行程 A」）
3. 包含同義詞、簡稱、俚語（例如「機票」+「飛」+「航班」）
4. 不要包含助詞/語氣詞（的、是、嗎、呢、哦）
5. 中文一律繁體
6. 6-12 個為佳，太少漏命中、太多誤命中
7. 不要解釋，直接輸出 JSON array

類別：${category || "general"}
問題：${question}
答案：${answer}

只輸出 JSON array，例如：["機票", "飛", "航班", "flight"]`;

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": model.api_key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: model.model_id,
        max_tokens: 300,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error("[kb/suggest-keywords] Anthropic error:", errText);
      return NextResponse.json({ error: "AI 呼叫失敗" }, { status: 500 });
    }

    const data = await res.json();
    const text: string = data.content?.[0]?.text || "";

    // 把 AI 輸出的 JSON array 解析出來（容錯：抓 [ 開頭 ] 結尾的部分）
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) {
      console.error("[kb/suggest-keywords] 無法解析 keywords：", text);
      return NextResponse.json({ error: "AI 回傳格式錯誤", raw: text }, { status: 500 });
    }
    const keywords: unknown = JSON.parse(match[0]);
    if (!Array.isArray(keywords)) {
      return NextResponse.json({ error: "AI 沒回傳 array" }, { status: 500 });
    }
    // 清理：去空白、去空字串、去重
    const cleaned = Array.from(
      new Set(
        keywords
          .filter((k): k is string => typeof k === "string")
          .map((k) => k.trim())
          .filter(Boolean)
      )
    );

    return NextResponse.json({ keywords: cleaned });
  } catch (err: any) {
    console.error("[kb/suggest-keywords] error:", err);
    return NextResponse.json({ error: err?.message || "Internal error" }, { status: 500 });
  }
}
