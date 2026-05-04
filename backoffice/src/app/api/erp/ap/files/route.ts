import { NextRequest, NextResponse } from "next/server";
import { attachFileToBill, AcuSessionRequiredError } from "@/lib/acumatica";
import { ACU_SESSION_COOKIE } from "@/lib/session";

export async function POST(req: NextRequest) {
  try {
    const acuCookie = req.cookies.get(ACU_SESSION_COOKIE)?.value || null;
    if (!acuCookie) {
      return NextResponse.json(
        { success: false, error: "ACU_SESSION_REQUIRED", message: "ERP 連線過期, 請重新登入" },
        { status: 401 }
      );
    }

    const form = await req.formData();
    const refNbr = form.get("refNbr") as string | null;
    const guid = form.get("guid") as string | null;
    if (!refNbr && !guid) return NextResponse.json({ success: false, error: "refNbr or guid required" }, { status: 400 });

    const files = form.getAll("files") as File[];
    if (files.length === 0) return NextResponse.json({ success: false, error: "no files" }, { status: 400 });

    const results: { filename: string; success: boolean; error?: string }[] = [];
    let sessionExpired = false;

    for (const file of files) {
      try {
        const buf = await file.arrayBuffer();
        await attachFileToBill({
          guid,
          refNbr,
          filename: file.name,
          fileBuffer: buf,
          mimeType: file.type || "application/octet-stream",
        }, acuCookie);
        results.push({ filename: file.name, success: true });
      } catch (e: unknown) {
        if (e instanceof AcuSessionRequiredError) {
          sessionExpired = true;
          // 後續檔案不用試了, ERP session 已掛
          results.push({ filename: file.name, success: false, error: "ACU_SESSION_REQUIRED" });
          break;
        }
        results.push({ filename: file.name, success: false, error: e instanceof Error ? e.message : String(e) });
      }
    }

    if (sessionExpired) {
      return NextResponse.json(
        { success: false, error: "ACU_SESSION_REQUIRED", message: "ERP 連線過期, 請重新登入", results },
        { status: 401 }
      );
    }

    const allOk = results.every((r) => r.success);
    return NextResponse.json({ success: allOk, results });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
