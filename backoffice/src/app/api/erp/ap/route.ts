import { NextRequest, NextResponse } from "next/server";
import { pushAPBill, AcuSessionRequiredError } from "@/lib/acumatica";
import { ACU_SESSION_COOKIE } from "@/lib/session";

export async function POST(req: NextRequest) {
  try {
    const acuCookie = req.cookies.get(ACU_SESSION_COOKIE)?.value || null;
    const body = await req.json();
    const result = await pushAPBill(body, acuCookie);
    return NextResponse.json({
      success: true,
      refNbr: result?.ReferenceNbr?.value ?? null,
      guid: result?.id ?? null,
    });
  } catch (err: unknown) {
    if (err instanceof AcuSessionRequiredError) {
      return NextResponse.json(
        { success: false, error: "ACU_SESSION_REQUIRED", message: "ERP 連線過期, 請重新登入" },
        { status: 401 }
      );
    }
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
