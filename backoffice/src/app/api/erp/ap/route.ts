import { NextRequest, NextResponse } from "next/server";
import { pushAPBill } from "@/lib/acumatica";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const result = await pushAPBill(body);
    return NextResponse.json({
      success: true,
      refNbr: result?.ReferenceNbr?.value ?? null,
      guid: result?.id ?? null,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
