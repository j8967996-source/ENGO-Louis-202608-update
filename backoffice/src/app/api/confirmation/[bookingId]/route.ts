// 訂房證明 (Booking Confirmation) — 跟 invoice 同樣的 SVG-overlay 模式
// 資料只抓 hotel_reservations,items 表格列出每間房的日期/類型/人數

import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";

const BEIGE = "#f0ede7";
const BAND = "#9d9c6e";          // 右側橄欖綠帶
const DARK = "#161514";
const PAGE_W = 794;
const PAGE_H = 1123;

// 座標 (px) — 從 confirmation-bg.png 目測 (BOOKING CONFIRMATION 兩行很高,所有座標下移)
const POS = {
  number_row: { x: 70, y: 295, w: 250, h: 24 },     // Number: <booking_number>
  date_row: { x: 320, y: 295, w: 255, h: 24 },      // Date: <today> (右邊不超過 band 579)
  items_area: { x: 70, y: 395, w: 480, h: 220 },    // 整塊 items (在 DATE/ITEM/PAX header 下方)
  invoice_to_block: { x: 590, y: 335, w: 162, h: 110 }, // Invoice to: <Name> (限縮在 band 內 579~754)
  due_date_block: { x: 590, y: 515, w: 162, h: 80 },    // Due Date: <date>
  // 蓋掉 SVG 裡 Subtotal/Total 區塊 (confirmation 不需要金額) — w 縮短不碰 band
  totals_mask: { x: 70, y: 655, w: 505, h: 180 },
};

// items 表格 3 欄 (相對 items_area.x=70) — DATE 對齊 SVG header; ITEM 改往左自畫(蓋掉 SVG header); PAX 中心對齊
const COL_X = { date: 16, item: 170, pax: 393 };
const COL_W = { date: 145, item: 220, pax: 70 };
// SVG 原 ITEM header 位置 (要被遮掉) — 放大但 w 縮短不超過 band 左邊界 (579)
const ITEM_HEADER_MASK = { x: 270, y: 348, w: 80, h: 30 };
// 我自畫的 ITEM header 位置 (跟 COL_X.item + items_area.x = 240 對齊)
const ITEM_HEADER_NEW = { x: 240, y: 355, w: 80, h: 22 };

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function fmtDate(d: string | Date) {
  return new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function fmtDateRange(start: string, end: string) {
  const s = new Date(start);
  const e = new Date(end);
  const day = (d: Date) => String(d.getDate()).padStart(2, "0");
  const mon = (d: Date) => d.toLocaleDateString("en-GB", { month: "short" });
  if (s.getFullYear() !== e.getFullYear()) return `${day(s)} ${mon(s)} ${s.getFullYear()} - ${day(e)} ${mon(e)} ${e.getFullYear()}`;
  if (s.getMonth() !== e.getMonth()) return `${day(s)} ${mon(s)} - ${day(e)} ${mon(e)} ${e.getFullYear()}`;
  return `${day(s)} - ${day(e)} ${mon(e)} ${e.getFullYear()}`;
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ bookingId: string }> }
) {
  const { bookingId } = await params;
  const url = new URL(req.url);
  const guestFilter = url.searchParams.get("guests")?.split(",").filter(Boolean) || null;
  const supabase = await createServiceClient();

  const [
    { data: booking },
    { data: guests },
    { data: hotels },
  ] = await Promise.all([
    supabase
      .from("bookings")
      .select("booking_number, start_date, end_date")
      .eq("id", bookingId)
      .single(),
    (guestFilter && guestFilter.length > 0
      ? supabase.from("guests").select("id, name_en, is_cancelled").eq("booking_id", bookingId).in("id", guestFilter).order("created_at")
      : supabase.from("guests").select("id, name_en, is_cancelled").eq("booking_id", bookingId).order("created_at")),
    supabase
      .from("hotel_reservations")
      .select("id, cloudbed_reservation_id, reservation_data")
      .eq("booking_id", bookingId)
      .order("created_at"),
  ]);

  if (!booking) {
    return new NextResponse("Booking not found", { status: 404 });
  }

  const guestNames = (guests || [])
    .filter((g) => !g.is_cancelled && g.name_en)
    .map((g) => g.name_en)
    .join("\n");

  const dueDate = fmtDate(new Date());

  // 從 hotel_reservations.reservation_data.assigned[] 展開成 items
  // ITEM = 飯店名 + 房間名(或房型);  PAX = 該訂房總人數,fallback booking 客人總數
  type Row = { date: string; item: string; pax: number };
  const rows: Row[] = [];
  const guestPaxFallback = (guests || []).filter((g) => !g.is_cancelled).length;
  for (const h of (hotels || []) as any[]) {
    const d = h.reservation_data;
    if (!d) continue;
    const hotelName = d.propertyName || "";
    const totalPax = (Number(d.adults) || 0) + (Number(d.children) || 0) || guestPaxFallback;
    if (Array.isArray(d.assigned) && d.assigned.length > 0) {
      for (const a of d.assigned) {
        const room = a.roomName || a.roomTypeName || "";
        const item = [hotelName, room].filter(Boolean).join(" · ") || "—";
        rows.push({
          date: a.startDate && a.endDate ? fmtDateRange(a.startDate, a.endDate) : (a.startDate || "—"),
          item,
          pax: totalPax,
        });
      }
    } else if (d.startDate && d.endDate) {
      const item = [hotelName, d.roomTypeName].filter(Boolean).join(" · ") || hotelName || "—";
      rows.push({
        date: fmtDateRange(d.startDate, d.endDate),
        item,
        pax: totalPax,
      });
    }
  }

  const truncItem = (s: string, n = 38) => s.length > n ? s.slice(0, n - 1) + "…" : s;
  const rowH = 32;
  const itemsRowsHtml = rows.map((r, i) => `
      <div class="row" style="top:${i * rowH}px">
        <div class="col-date">${escapeHtml(r.date)}</div>
        <div class="col-item">${escapeHtml(truncItem(r.item))}</div>
        <div class="col-pax">${r.pax || "—"}</div>
      </div>`).join("");

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Confirmation ${escapeHtml(booking.booking_number)}</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #ddd; font-family: 'Inter', system-ui, -apple-system, sans-serif; }
  body { display: flex; justify-content: center; padding: 20px; }

  .page {
    position: relative;
    width: ${PAGE_W}px;
    height: ${PAGE_H}px;
    overflow: hidden;
  }
  .page > .bg {
    position: absolute; inset: 0;
    width: 100%; height: 100%;
    user-select: none; pointer-events: none;
  }

  .overlay {
    position: absolute;
    overflow: hidden;
    background: transparent;
    color: ${DARK};
    font-weight: bold;
    font-size: 13px;
    line-height: 18px;
    white-space: pre-line;
  }
  .overlay.right-band { color: ${BEIGE}; }   /* 右側帶 (白文字) */

  .items {
    position: absolute;
    left: ${POS.items_area.x}px;
    top: ${POS.items_area.y}px;
    width: ${POS.items_area.w}px;
    height: ${POS.items_area.h}px;
    background: transparent;
  }
  .items .row {
    position: absolute;
    left: 0; width: 100%;
    height: ${rowH}px;
    color: ${DARK};
    font-weight: bold;
    font-size: 11px;          /* 字體小一點 */
    line-height: ${rowH}px;
  }
  .items .col-date { position: absolute; left: ${COL_X.date}px; width: ${COL_W.date}px; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .items .col-item { position: absolute; left: ${COL_X.item}px; width: ${COL_W.item}px; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .items .col-pax  { position: absolute; left: ${COL_X.pax}px;  width: ${COL_W.pax}px;  text-align: center; }

  .actions { position: fixed; top: 12px; right: 12px; display: flex; gap: 8px; z-index: 1000; }
  .actions button {
    background: #74a2b4; color: white; border: none;
    padding: 8px 14px; font-size: 13px; cursor: pointer; border-radius: 4px;
    font-family: inherit;
  }
  .actions button:disabled { opacity: .5; cursor: wait; }
</style>
<script src="https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js"></script>
</head>
<body>
  <div class="actions">
    <button id="dl-btn" onclick="downloadPng()">下載 PNG</button>
  </div>

  <div class="page" id="confirmation-page">
    <img class="bg" src="/confirmation-bg.png" alt="">

    <div class="overlay" style="left:${POS.number_row.x}px;top:${POS.number_row.y}px;width:${POS.number_row.w}px;height:${POS.number_row.h}px;white-space:nowrap;background:${BEIGE}"><span style="font-weight:bold">Number:</span>  ${escapeHtml(booking.booking_number)}</div>

    <div class="overlay" style="left:${POS.date_row.x}px;top:${POS.date_row.y}px;width:${POS.date_row.w}px;height:${POS.date_row.h}px;white-space:nowrap;background:${BEIGE}"><span style="font-weight:bold">Date:</span> ${escapeHtml(dueDate)}</div>

    <div class="items">${itemsRowsHtml || '<div class="row" style="top:0;color:#9ca3af;font-weight:normal"><div class="col-date" style="width:100%">No hotel reservations</div></div>'}</div>

    <!-- Mask Subtotal / Total 區 (confirmation 不需要) -->
    <div style="position:absolute;left:${POS.totals_mask.x}px;top:${POS.totals_mask.y}px;width:${POS.totals_mask.w}px;height:${POS.totals_mask.h}px;background:${BEIGE}"></div>

    <!-- 蓋掉 SVG 原 ITEM header + 自畫 ITEM 在較左位置 -->
    <div style="position:absolute;left:${ITEM_HEADER_MASK.x}px;top:${ITEM_HEADER_MASK.y}px;width:${ITEM_HEADER_MASK.w}px;height:${ITEM_HEADER_MASK.h}px;background:${BEIGE}"></div>
    <div style="position:absolute;left:${ITEM_HEADER_NEW.x}px;top:${ITEM_HEADER_NEW.y}px;width:${ITEM_HEADER_NEW.w}px;height:${ITEM_HEADER_NEW.h}px;color:#000;font-size:13px;font-weight:bold;letter-spacing:2px">ITEM</div>

    <div class="overlay right-band" style="left:${POS.invoice_to_block.x}px;top:${POS.invoice_to_block.y}px;width:${POS.invoice_to_block.w}px;height:${POS.invoice_to_block.h}px;background:${BAND}">Invoice to:
${escapeHtml(guestNames || "—")}</div>

    <div class="overlay right-band" style="left:${POS.due_date_block.x}px;top:${POS.due_date_block.y}px;width:${POS.due_date_block.w}px;height:${POS.due_date_block.h}px;background:${BAND}">Due Date:
${escapeHtml(dueDate)}</div>
  </div>

<script>
async function downloadPng() {
  const btn = document.getElementById('dl-btn');
  const page = document.getElementById('confirmation-page');
  btn.disabled = true;
  btn.textContent = '產生中...';
  try {
    const bg = page.querySelector('img.bg');
    if (bg && !bg.complete) await new Promise(r => bg.addEventListener('load', r, { once: true }));

    const canvas = await html2canvas(page, {
      scale: 3,
      useCORS: true,
      backgroundColor: null,
      logging: false,
    });
    canvas.toBlob((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = ${JSON.stringify(`confirmation-${booking.booking_number}.png`)};
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  } catch (err) {
    alert('截圖失敗: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '下載 PNG';
  }
}
</script>
</body>
</html>`;

  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
