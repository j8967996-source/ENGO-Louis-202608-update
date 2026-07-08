"use client";

// 訂單行程表 PNG：admin / 客服 可上傳-換-刪；所有人(含導遊)可下載/檢視。
// 單一圖片，存在 bookings.itinerary_image_url，重傳即覆蓋(並清掉舊檔)。

import { useRef, useState } from "react";
import { Upload, Download, Eye, Trash2, Loader2, Image as ImageIcon } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { useRole } from "@/components/role-provider";
import { can } from "@/lib/permissions";
import type { BookingData } from "@/app/(app)/bookings/[id]/page";

const BUCKET = "itinerary-files";

// 從 public URL 反推 storage 內的相對路徑，用來刪舊檔。取不到就回 null。
function pathFromUrl(url: string | null): string | null {
  if (!url) return null;
  const marker = `/${BUCKET}/`;
  const i = url.indexOf(marker);
  return i === -1 ? null : url.slice(i + marker.length);
}

export function ItineraryFile({ booking }: { booking: BookingData }) {
  const supabase = createClient();
  const role = useRole();
  const canWrite = can(role, "booking.itinerary.write");
  const [url, setUrl] = useState<string | null>(booking.itinerary_image_url);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // 允許再次選同一檔
    if (!file) return;
    if (!/image\/(png|jpeg)/.test(file.type)) {
      toast.error("Please select a PNG or JPG image");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error("Image must be under 10MB");
      return;
    }
    setBusy(true);
    try {
      const ext = file.name.split(".").pop() || "png";
      const path = `${booking.id}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from(BUCKET)
        .upload(path, file, { cacheControl: "3600", upsert: false });
      if (upErr) throw upErr;
      const { data: urlData } = supabase.storage.from(BUCKET).getPublicUrl(path);
      const publicUrl = urlData.publicUrl;

      const { error: dbErr } = await supabase
        .from("bookings")
        .update({ itinerary_image_url: publicUrl })
        .eq("id", booking.id);
      if (dbErr) throw dbErr;

      // 換圖成功後清掉舊檔 (best-effort，失敗不擋)
      const oldPath = pathFromUrl(url);
      if (oldPath) await supabase.storage.from(BUCKET).remove([oldPath]);

      setUrl(publicUrl);
      toast.success("Itinerary uploaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  // 跨網域圖片的 download 屬性會被忽略，改抓 blob 再存檔，確保導遊點了真的下載。
  async function handleDownload() {
    if (!url) return;
    setBusy(true);
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      const ext = (blob.type.split("/")[1] || "png").replace("jpeg", "jpg");
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = `itinerary-${booking.booking_number || booking.id}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
    } catch {
      toast.error("Download failed — use \"Itinerary\" to open it, then long-press / right-click to save");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    if (!url) return;
    if (!confirm("Delete this itinerary?")) return;
    setBusy(true);
    try {
      const { error: dbErr } = await supabase
        .from("bookings")
        .update({ itinerary_image_url: null })
        .eq("id", booking.id);
      if (dbErr) throw dbErr;
      const p = pathFromUrl(url);
      if (p) await supabase.storage.from(BUCKET).remove([p]);
      setUrl(null);
      toast.success("Itinerary deleted");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  const btn =
    "flex items-center gap-1 rounded-md border border-[#d1d5db] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#f3f4f6] disabled:opacity-50";

  return (
    <div className="flex items-center gap-2">
      {url ? (
        <>
          {/* 檢視 (新分頁開圖) */}
          <a href={url} target="_blank" rel="noopener noreferrer" className={btn} title="View itinerary">
            <Eye className="h-3.5 w-3.5" /> Itinerary
          </a>
          {/* 下載 (導遊也用這顆) */}
          <button onClick={handleDownload} disabled={busy} className={btn} title="Download itinerary">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Download
          </button>
          {canWrite && (
            <>
              <button onClick={() => fileRef.current?.click()} disabled={busy} className={btn} title="Replace image">
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} Replace
              </button>
              <button
                onClick={handleRemove}
                disabled={busy}
                className="flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                title="Delete itinerary"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </>
      ) : canWrite ? (
        <button onClick={() => fileRef.current?.click()} disabled={busy} className={btn} title="Upload itinerary PNG">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} Upload Itinerary
        </button>
      ) : (
        // 導遊/唯讀角色且尚未上傳
        <span className="flex items-center gap-1 text-xs text-[#9ca3af]">
          <ImageIcon className="h-3.5 w-3.5" /> No itinerary
        </span>
      )}
      <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={handleFile} />
    </div>
  );
}
