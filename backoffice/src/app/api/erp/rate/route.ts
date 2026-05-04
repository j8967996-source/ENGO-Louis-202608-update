import { NextRequest, NextResponse } from "next/server";
import { getCurrencyRate } from "@/lib/acumatica";

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const date = url.searchParams.get("date") || new Date().toISOString().slice(0, 10);
    const from = url.searchParams.get("from") || "TWD";
    const to = url.searchParams.get("to") || "PHP";
    const rate = await getCurrencyRate({ date, from, to });
    if (rate == null) return NextResponse.json({ success: false, error: "rate not found" }, { status: 404 });
    return NextResponse.json({ success: true, rate, date, from, to });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
