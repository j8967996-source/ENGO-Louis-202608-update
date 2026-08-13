import { NextRequest, NextResponse } from "next/server";
import { pushGLEntry, AcuSessionRequiredError } from "@/lib/acumatica";
import { ACU_SESSION_COOKIE } from "@/lib/session";

export async function POST(req: NextRequest) {
  try {
    const acuCookie = req.cookies.get(ACU_SESSION_COOKIE)?.value || null;
    const body = await req.json();
    console.log("[ERP/GL] sending lines:", JSON.stringify(body.lines));
    const { entry, released, releaseError } = await pushGLEntry(body, acuCookie);
    console.log("[ERP/GL] response:", JSON.stringify(entry).slice(0, 1000));
    if (releaseError) console.warn("[ERP/GL] release warning:", releaseError);
    // 傳票建起來就算 success. release 失敗另外用 releaseError 帶出去,
    // 讓前端顯示「已建立但仍在 Hold」而不是整筆當失敗 (單已經在 ERP 裡了, 重試會重複).
    return NextResponse.json({
      success: true,
      batchNbr: entry?.BatchNbr?.value ?? null,
      released,
      releaseError,
    });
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
