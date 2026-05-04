import { NextRequest, NextResponse } from "next/server";
import { getAcumaticaCurrencyRate, AcuSessionRequiredError } from "@/lib/acumatica";
import { createServiceClient } from "@/lib/supabase/server";
import { ACU_SESSION_COOKIE } from "@/lib/session";

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

// GET /api/acumatica/currency-rate?date=YYYY-MM-DD&toCurrency=PHP&fromCurrency=TWD
//
// 回傳:
//   { rate, source: "acumatica" | "fallback", effectiveDate }
//
// 流程:
//   1. 有 acu-session cookie -> 試打 Acumatica CM301000.
//   2. ERP 拿不到 (沒登入 / API 失敗 / 該日無匯率) -> 回 created_at 最接近 date 的 booking.exchange_rate.
//   3. 連 fallback 都沒有 -> 404.
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const date = url.searchParams.get("date") || new Date().toISOString().slice(0, 10);
  const toCurrency = url.searchParams.get("toCurrency") || "PHP";
  const fromCurrency = url.searchParams.get("fromCurrency") || "TWD";
  const acuCookie = req.cookies.get(ACU_SESSION_COOKIE)?.value || null;

  if (acuCookie) {
    try {
      const result = await getAcumaticaCurrencyRate(
        { toCurrency, fromCurrency, date },
        acuCookie
      );
      if (result?.rate) {
        return NextResponse.json({
          rate: round4(result.rate),
          source: "acumatica",
          effectiveDate: result.effectiveDate,
        });
      }
    } catch (err) {
      if (!(err instanceof AcuSessionRequiredError)) {
        console.warn("[currency-rate] Acumatica fetch failed:", err);
      }
    }
  }

  try {
    const supabase = await createServiceClient();
    // 找 created_at 跟目標 date 最接近的有匯率的 booking:
    // 先試 created_at <= date 中最新的, 沒有再退 created_at > date 中最早的.
    const before = await supabase
      .from("bookings")
      .select("exchange_rate, created_at")
      .not("exchange_rate", "is", null)
      .lte("created_at", `${date}T23:59:59.999Z`)
      .order("created_at", { ascending: false })
      .limit(1);
    let row = before.data?.[0];
    if (!row) {
      const after = await supabase
        .from("bookings")
        .select("exchange_rate, created_at")
        .not("exchange_rate", "is", null)
        .gt("created_at", `${date}T23:59:59.999Z`)
        .order("created_at", { ascending: true })
        .limit(1);
      row = after.data?.[0];
    }
    if (row?.exchange_rate != null) {
      return NextResponse.json({
        rate: round4(Number(row.exchange_rate)),
        source: "fallback",
        effectiveDate: null,
      });
    }
  } catch (err) {
    console.warn("[currency-rate] Fallback query failed:", err);
  }

  return NextResponse.json({ error: "No exchange rate available" }, { status: 404 });
}
