import { NextRequest, NextResponse } from "next/server";
import { attachFileToBill, AcuSessionRequiredError } from "@/lib/acumatica";
import { ACU_SESSION_COOKIE } from "@/lib/session";
import { ATTACHMENT_MAX_TOTAL_BYTES } from "@/lib/constants";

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

    // 前端已經擋過一次, 這裡再擋一次當保險 (直接打 API、或平台上限被調高的情況).
    // 註: 在 Vercel 上超過 4.5MB 的 request 會在進到這裡之前就被平台擋掉,
    // 所以這段主要是本機開發跟自架時才會生效.
    const totalBytes = files.reduce((s, f) => s + f.size, 0);
    if (totalBytes > ATTACHMENT_MAX_TOTAL_BYTES) {
      const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;
      return NextResponse.json(
        { success: false, error: `Attachments total ${mb(totalBytes)}, over the ${mb(ATTACHMENT_MAX_TOTAL_BYTES)} limit` },
        { status: 413 }
      );
    }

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
