import { NextRequest, NextResponse } from "next/server";
import { pushGLEntry, AcuSessionRequiredError } from "@/lib/acumatica";
import { ACU_SESSION_COOKIE } from "@/lib/session";

export async function POST(req: NextRequest) {
  try {
    const acuCookie = req.cookies.get(ACU_SESSION_COOKIE)?.value || null;
    const body = await req.json();
    console.log("[ERP/GL] sending lines:", JSON.stringify(body.lines));
    const result = await pushGLEntry(body, acuCookie);
    console.log("[ERP/GL] response:", JSON.stringify(result).slice(0, 1000));
    return NextResponse.json({ success: true, batchNbr: result?.BatchNbr?.value ?? null });
  } catch (err: unknown) {
    if (err instanceof AcuSessionRequiredError) {
      return NextResponse.json(
        { success: false, error: "ACU_SESSION_REQUIRED", message: "ERP 連線過期, 請重新登入" },
        { status: 401 }
      );
    }
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("[ERP/GL] error:", msg);
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
