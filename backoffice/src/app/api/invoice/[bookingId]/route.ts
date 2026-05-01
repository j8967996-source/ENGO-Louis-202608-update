// 用 Yuna Canva 設計的 SVG 當背景,只在 placeholder 上疊真實資料
// 不重做版型 — SVG 全部原樣顯示,需要替換的位置用同色矩形遮起來再放新文字

import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";

// 顏色
const BEIGE = "#f0ede7";
const BLUE = "#74a2b4";
const DARK = "#161514";
const TITLE_DARK = "#414044";

// SVG 原始尺寸 (A4 portrait @ 96dpi)
const PAGE_W = 794;
const PAGE_H = 1123;

// 遮蓋 + 替換位置 (px, 從 PNG render 目測; 可微調)
// 改用「整行覆蓋」: 連 label 一起遮,自己 render "Label: Value"
const POS = {
  // 左/中區 (beige bg, dark text)
  number_row: { x: 70, y: 273, w: 300, h: 24 },              // 整行 Number: <name>
  date_row: { x: 320, y: 273, w: 275, h: 24 },               // 整行 Date: <date> (Safari 字寬大)
  items_area: { x: 70, y: 388, w: 480, h: 270 },             // items 區
  subtotal_value: { x: 466, y: 681, w: 112, h: 18 },         // 只蓋 <subtotal>
  total_value: { x: 466, y: 776, w: 112, h: 18 },            // 跟 subtotal 對齊同 x
  // 右側藍底區 (blue bg, white text) - 整塊蓋掉 label + value
  invoice_to_block: { x: 605, y: 332, w: 145, h: 90 },       // Invoice to: + <Name> (蓋住整塊)
  due_date_block: { x: 605, y: 510, w: 145, h: 65 },         // Due Date: + <date>
};

// items 表格欄位 x (相對 items_area.x=70 — 從 PNG 實測 header 位置: ITEM@86, PRICE@298, QTY@396, AMOUNT@468)
const COL_X = { item: 16, price: 228, qty: 326, amount: 398 };
const COL_W = { item: 200, price: 90, qty: 65, amount: 80 };

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function fmtMoney(n: number) {
  return "$" + Math.round(Number(n)).toLocaleString("en-US");
}

function fmtDate(d: string | Date) {
  return new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

// 旅遊期間: 同月「13 - 17 May 2026」/ 同年不同月「30 Apr - 5 May 2026」/ 不同年「30 Dec 2025 - 5 Jan 2026」
function fmtTravelPeriod(start: string | Date, end: string | Date) {
  const s = new Date(start);
  const e = new Date(end);
  const day = (d: Date) => String(d.getDate()).padStart(2, "0");
  const mon = (d: Date) => d.toLocaleDateString("en-GB", { month: "short" });
  const yr = (d: Date) => d.getFullYear();
  if (yr(s) !== yr(e)) {
    return `${day(s)} ${mon(s)} ${yr(s)} - ${day(e)} ${mon(e)} ${yr(e)}`;
  }
  if (s.getMonth() !== e.getMonth()) {
    return `${day(s)} ${mon(s)} - ${day(e)} ${mon(e)} ${yr(e)}`;
  }
  return `${day(s)} - ${day(e)} ${mon(e)} ${yr(e)}`;
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ bookingId: string }> }
) {
  const { bookingId } = await params;
  const url = new URL(req.url);
  // ?guests=id1,id2,... — 只列指定 guest 在 Invoice to。沒帶就全部
  const guestFilter = url.searchParams.get("guests")?.split(",").filter(Boolean) || null;
  const supabase = await createServiceClient();

  // 抓 booking + 旅客 + folio_lines (revenue, 非 void) — 計費以 folio_lines 為準
  const [
    { data: booking },
    { data: guests },
    { data: folios },
  ] = await Promise.all([
    supabase
      .from("bookings")
      .select("booking_number, start_date, end_date")
      .eq("id", bookingId)
      .single(),
    (guestFilter && guestFilter.length > 0
      ? supabase
          .from("guests")
          .select("id, name_en, is_cancelled")
          .eq("booking_id", bookingId)
          .in("id", guestFilter)
          .order("created_at")
      : supabase
          .from("guests")
          .select("id, name_en, is_cancelled")
          .eq("booking_id", bookingId)
          .order("created_at")),
    supabase
      .from("folio_lines")
      .select("amount, description, type, status")
      .eq("booking_id", bookingId)
      .eq("type", "revenue")
      .neq("status", "void")
      .order("created_at"),
  ]);

  if (!booking) {
    return new NextResponse("Booking not found", { status: 404 });
  }

  // 客戶英文名 (排除 cancelled)
  const guestNames = (guests || [])
    .filter((g) => !g.is_cancelled && g.name_en)
    .map((g) => g.name_en)
    .join("\n");

  // Travel period (短格式: 同月省年/月)
  const travelPeriod = fmtTravelPeriod(booking.start_date, booking.end_date);

  // Due date = 今天 (發 invoice 那天)
  const dueDate = fmtDate(new Date());

  // folio_lines → invoice rows
  // (1) "Group Fee 5,000 × 7 pax" 抓出 unit_price × qty
  // (2) 其他描述: " - " 取最後一段 (e.g. "HHO-OV - H OV (Upgrade)" → "H OV (Upgrade)")
  type Row = { name: string; price: number; qty: number; amount: number };
  const rows: Row[] = ((folios || []) as any[]).map((f) => {
    const raw: string = f.description || "Charge";
    const m = raw.match(/^(.+?)\s+([\d,]+(?:\.\d+)?)\s*[×x]\s*(\d+)\s*pax\s*$/i);
    if (m) {
      return {
        name: m[1].trim(),
        price: Number(m[2].replace(/,/g, "")),
        qty: Number(m[3]),
        amount: Number(f.amount),
      };
    }
    // 取最後一段 ` - ` 之後的部分當品名
    const parts = raw.split(" - ");
    const cleanName = parts[parts.length - 1].trim();
    return { name: cleanName, price: Number(f.amount), qty: 1, amount: Number(f.amount) };
  });

  const subtotal = rows.reduce((s, r) => s + r.amount, 0);
  const total = subtotal; // 目前沒稅金或折扣欄位

  // Items table HTML
  const rowH = 32; // 每行高度 (px)
  // 長品名截斷 (Safari CSS ellipsis 偶爾失效,JS 兜底)
  const truncName = (s: string, n = 28) => s.length > n ? s.slice(0, n - 1) + "…" : s;
  const itemsRowsHtml = rows.map((r, i) => `
      <div class="row" style="top:${i * rowH}px">
        <div class="col-item">${escapeHtml(truncName(r.name))}</div>
        <div class="col-price">${fmtMoney(r.price)}</div>
        <div class="col-qty">${r.qty}</div>
        <div class="col-amount">${fmtMoney(r.amount)}</div>
      </div>`).join("");

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Invoice ${escapeHtml(booking.booking_number)}</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #ddd; font-family: 'Inter', system-ui, -apple-system, sans-serif; }
  body { display: flex; justify-content: center; padding: 20px; }
  @media print { body { background: white; padding: 0; } }

  .page {
    position: relative;
    width: ${PAGE_W}px;
    height: ${PAGE_H}px;
    overflow: hidden;
  }
  .page > .bg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    user-select: none;
    pointer-events: none;
  }

  .overlay {
    position: absolute;
    overflow: hidden;
    /* SVG 已清乾淨,不需要遮罩 — 透明背景直接疊文字 */
    background: transparent;
    color: ${DARK};
    font-weight: bold;
    font-size: 13px;
    line-height: 18px;
    white-space: pre-line;
  }
  .overlay.blue-bg { color: ${BEIGE}; }   /* 藍帶上的白文字 */

  /* Items 區塊內部 4 欄 */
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
    left: 0;
    width: 100%;
    height: ${rowH}px;
    color: ${DARK};
    font-weight: bold;
    font-size: 13px;
    line-height: ${rowH}px;
  }
  .items .col-item   { position: absolute; left: ${COL_X.item}px;   width: ${COL_W.item}px;   text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .items .col-price  { position: absolute; left: ${COL_X.price}px;  width: ${COL_W.price}px;  text-align: left; }
  .items .col-qty    { position: absolute; left: ${COL_X.qty}px;    width: ${COL_W.qty}px;    text-align: left; }
  .items .col-amount { position: absolute; left: ${COL_X.amount}px; width: ${COL_W.amount}px; text-align: left; }

  /* 下載按鈕 (僅螢幕顯示, 不會被截進 PNG) */
  .actions {
    position: fixed; top: 12px; right: 12px;
    display: flex; gap: 8px;
    z-index: 1000;
  }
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

  <div class="page" id="invoice-page">
    <img class="bg" src="/invoice-bg.png" alt="">
    <!-- Number 整行 (連 label 一起重畫) -->
    <div class="overlay" style="left:${POS.number_row.x}px;top:${POS.number_row.y}px;width:${POS.number_row.w}px;height:${POS.number_row.h}px;white-space:nowrap"><span style="font-weight:bold">Number:</span>  ${escapeHtml(booking.booking_number)}</div>

    <!-- Date 整行 (旅遊期間) -->
    <div class="overlay" style="left:${POS.date_row.x}px;top:${POS.date_row.y}px;width:${POS.date_row.w}px;height:${POS.date_row.h}px;white-space:nowrap"><span style="font-weight:bold">Date:</span> ${escapeHtml(travelPeriod)}</div>

    <!-- Items table -->
    <div class="items">${itemsRowsHtml || '<div class="row" style="top:0;color:#9ca3af;font-weight:normal"><div class="col-item" style="width:100%">No items</div></div>'}</div>

    <!-- Subtotal -->
    <div class="overlay" style="left:${POS.subtotal_value.x}px;top:${POS.subtotal_value.y}px;width:${POS.subtotal_value.w}px;height:${POS.subtotal_value.h}px">${fmtMoney(subtotal)}</div>

    <!-- Total -->
    <div class="overlay" style="left:${POS.total_value.x}px;top:${POS.total_value.y}px;width:${POS.total_value.w}px;height:${POS.total_value.h}px">${fmtMoney(total)}</div>

    <!-- Invoice to: 整塊 (label + 名字) -->
    <div class="overlay blue-bg" style="left:${POS.invoice_to_block.x}px;top:${POS.invoice_to_block.y}px;width:${POS.invoice_to_block.w}px;height:${POS.invoice_to_block.h}px">Invoice to:
${escapeHtml(guestNames || "—")}</div>

    <!-- Due Date: 整塊 (label + 日期) -->
    <div class="overlay blue-bg" style="left:${POS.due_date_block.x}px;top:${POS.due_date_block.y}px;width:${POS.due_date_block.w}px;height:${POS.due_date_block.h}px">Due Date:
${escapeHtml(dueDate)}</div>
  </div>

<script>
async function downloadPng() {
  const btn = document.getElementById('dl-btn');
  const page = document.getElementById('invoice-page');
  btn.disabled = true;
  btn.textContent = '產生中...';
  try {
    // 等 SVG 背景載完再截圖,免得截到空白
    const bg = page.querySelector('img.bg');
    if (bg && !bg.complete) await new Promise(r => bg.addEventListener('load', r, { once: true }));

    const canvas = await html2canvas(page, {
      scale: 3,           // 3x 解析度,logo 跟細字不糊
      useCORS: true,
      backgroundColor: null,
      logging: false,
    });
    canvas.toBlob((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = ${JSON.stringify(`invoice-${booking.booking_number}.png`)};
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
