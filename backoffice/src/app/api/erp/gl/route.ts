import { NextRequest, NextResponse } from "next/server";
import { pushGLEntry } from "@/lib/acumatica";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    console.log("[ERP/GL] sending lines:", JSON.stringify(body.lines));
    const result = await pushGLEntry(body);
    console.log("[ERP/GL] response:", JSON.stringify(result).slice(0, 1000));
    return NextResponse.json({ success: true, batchNbr: result?.BatchNbr?.value ?? null });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("[ERP/GL] error:", msg);
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
