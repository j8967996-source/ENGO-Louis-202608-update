import { NextRequest, NextResponse } from "next/server";
import { attachFileToBill } from "@/lib/acumatica";

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const refNbr = form.get("refNbr") as string | null;
    const guid = form.get("guid") as string | null;
    if (!refNbr && !guid) return NextResponse.json({ success: false, error: "refNbr or guid required" }, { status: 400 });

    const files = form.getAll("files") as File[];
    if (files.length === 0) return NextResponse.json({ success: false, error: "no files" }, { status: 400 });

    const results: { filename: string; success: boolean; error?: string }[] = [];
    for (const file of files) {
      try {
        const buf = await file.arrayBuffer();
        await attachFileToBill({
          guid,
          refNbr,
          filename: file.name,
          fileBuffer: buf,
          mimeType: file.type || "application/octet-stream",
        });
        results.push({ filename: file.name, success: true });
      } catch (e: unknown) {
        results.push({ filename: file.name, success: false, error: e instanceof Error ? e.message : String(e) });
      }
    }
    const allOk = results.every((r) => r.success);
    return NextResponse.json({ success: allOk, results });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
