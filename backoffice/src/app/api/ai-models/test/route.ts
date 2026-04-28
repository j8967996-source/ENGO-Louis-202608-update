import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  const { base_url, api_key, model_id, message } = await req.json();

  if (!base_url || !api_key || !model_id) {
    return NextResponse.json({ error: "Missing base_url, api_key, or model_id" }, { status: 400 });
  }

  const url = `${base_url.replace(/\/$/, "")}/chat/completions`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${api_key}`,
      },
      body: JSON.stringify({
        model: model_id,
        max_tokens: 100,
        messages: [{ role: "user", content: message || "Hello" }],
      }),
    });

    const rawText = await res.text();
    let data: any = null;
    try { data = JSON.parse(rawText); } catch {}

    if (!res.ok || data?.error) {
      const errMsg =
        data?.error?.message ||
        (data?.error && JSON.stringify(data.error)) ||
        rawText ||
        `HTTP ${res.status}`;
      return NextResponse.json(
        { error: `HTTP ${res.status}: ${errMsg}` },
        { status: 200 }
      );
    }

    return NextResponse.json({ reply: data?.choices?.[0]?.message?.content || "" });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 200 });
  }
}
