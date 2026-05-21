// 報價單 PNG: SVG 模板當背景, 疊上動態欄位.
// 參考 /api/invoice/[bookingId] 做法 — 回傳完整 HTML page (含下載按鈕), 前端 window.open.

import { NextResponse } from "next/server";

// SVG viewBox 595.5 x 842.25 (A4 portrait)
const PAGE_W = 595;
const PAGE_H = 842;

// 各欄位位置 (px, 對齊 SVG 內 label 實測). Page = 595x842, 超出 595 會被 overflow:hidden 切掉.
const POS = {
  number_value:  { x: 116, y: 205, w: 170, h: 22 },       // Number: <value>
  date_value:    { x: 288, y: 205, w: 170, h: 22 },       // Date: <value>
  items_row:     { x: 0,   y: 290, w: 460, h: 26 },       // 單行: ITEM / PRICE / QTY / AMOUNT (起點 0, COL_X 為絕對 CSS x)
  total_value:   { x: 350, y: 568, w: 120, h: 22 },       // Total 數字 (靠左對齊 label)
  deposit_value: { x: 350, y: 617, w: 120, h: 22 },       // Deposit 數字 = 總價 × 50% (靠左對齊 label)
  to_value:      { x: 455, y: 275, w: 130, h: 60 },       // 右側綠帶 To: 客戶名 (靠左對齊 label)
  due_value:     { x: 455, y: 410, w: 130, h: 22 },       // 右側綠帶 Due Date: 日期 (靠左對齊 label)
};

// items row 4 欄絕對位置 (對齊 SVG header 左緣). 從 debug grid 量出.
const COL_X = { item: 60, price: 221, qty: 300, amount: 353 };
const COL_W = { item: 145, price: 80, qty: 60,  amount: 100 };

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function fmtMoney(n: number) {
  return "NT$ " + Math.round(Number(n)).toLocaleString("en-US");
}

function fmtDate(d: Date) {
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

// 旅遊期間: 同月「13 - 17 May 2026」/ 同年不同月「30 Apr - 5 May 2026」/ 不同年「30 Dec 2025 - 5 Jan 2026」
function fmtTravelPeriod(startStr: string, endStr: string) {
  const s = new Date(startStr);
  const e = new Date(endStr);
  if (isNaN(s.getTime()) || isNaN(e.getTime())) return "";
  const day = (d: Date) => String(d.getDate()).padStart(2, "0");
  const mon = (d: Date) => d.toLocaleDateString("en-GB", { month: "short" });
  const yr = (d: Date) => d.getFullYear();
  if (s.getTime() === e.getTime()) {
    return `${day(s)} ${mon(s)} ${yr(s)}`;
  }
  if (yr(s) !== yr(e)) return `${day(s)} ${mon(s)} ${yr(s)} - ${day(e)} ${mon(e)} ${yr(e)}`;
  if (s.getMonth() !== e.getMonth()) return `${day(s)} ${mon(s)} - ${day(e)} ${mon(e)} ${yr(e)}`;
  return `${day(s)} - ${day(e)} ${mon(e)} ${yr(e)}`;
}

function autoNumber() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `Q-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}`;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams;
  const totalNum = Number((q.get("total") || "0").replace(/[^\d.-]/g, ""));
  const totalStr = totalNum > 0 ? fmtMoney(totalNum) : "—";

  const customer = q.get("customer") || "";
  const number = q.get("number") || autoNumber();
  const travelPeriod = fmtTravelPeriod(q.get("travel_start") || "", q.get("travel_end") || "");

  const dueDate = fmtDate(new Date(Date.now() + 7 * 86400000));

  const itemName = q.get("item_name") || "";
  const itemPrice = Number(q.get("item_price") || "0");
  const itemQty = Number(q.get("item_qty") || "0");
  const itemAmount = Number(q.get("item_amount") || "0");
  const lang = q.get("lang") === "en" ? "en" : "zh";
  const bgSrc = lang === "en" ? "/quotation-template-en.svg" : "/quotation-template.svg";

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Quotation</title>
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
    background: #f0ede7;
  }
  .page > .bg { position: absolute; inset: 0; width: 100%; height: 100%; user-select: none; pointer-events: none; }

  .overlay {
    position: absolute;
    overflow: hidden;
    background: transparent;
    color: #3a3a3a;
    font-weight: bold;
    font-size: 11px;
    line-height: 20px;
    white-space: nowrap;
  }
  .overlay.right { text-align: right; }
  .overlay.blue { color: #f0ede7; font-size: 11px; line-height: 20px; white-space: pre-line; text-align: left; }

  /* block: 蓋掉 SVG 原本 label 區, 自己重畫. width:max-content 讓區塊大小貼合文字, 不留多餘色塊. */
  .block {
    position: absolute;
    background: #f0ede7;
    color: #161514;
    font-size: 11px;
    line-height: 20px;
    font-weight: bold;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    width: max-content;
  }
  .block.green { background: #83ccbb; color: #f0ede7; }
  .block .lbl { font-weight: bold; }
  .block .val { font-weight: normal; }

  /* ITEM row */
  .items-row {
    position: absolute;
    left: ${POS.items_row.x}px;
    top: ${POS.items_row.y}px;
    width: ${POS.items_row.w}px;
    height: ${POS.items_row.h}px;
    color: #3a3a3a;
    font-weight: bold;
    font-size: 11px;
    line-height: ${POS.items_row.h}px;
  }
  .items-row .col-item   { position: absolute; left: ${COL_X.item}px;   width: ${COL_W.item}px;   text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .items-row .col-price  { position: absolute; left: ${COL_X.price}px;  width: ${COL_W.price}px;  text-align: left; white-space: nowrap; }
  .items-row .col-qty    { position: absolute; left: ${COL_X.qty}px;    width: ${COL_W.qty}px;    text-align: left; }
  .items-row .col-amount { position: absolute; left: ${COL_X.amount}px; width: ${COL_W.amount}px; text-align: left; white-space: nowrap; }

  .actions { position: fixed; top: 12px; right: 12px; display: flex; gap: 8px; z-index: 1000; }
  .actions button {
    background: #74a2b4; color: white; border: none;
    padding: 8px 14px; font-size: 13px; cursor: pointer; border-radius: 4px; font-family: inherit;
  }
  .actions button:disabled { opacity: .5; cursor: wait; }
</style>
<script src="https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js"></script>
</head>
<body>
  <div class="actions">
    <button id="dl-btn" onclick="downloadPng()">下載 PNG</button>
  </div>

  <div class="page" id="quotation-page">
    <img class="bg" src="${bgSrc}" alt="">

    <!-- Number 區塊: 蓋掉 SVG label, 自己重畫 -->
    <div class="block" style="left:60px;top:200px;height:24px;padding:0 10px;">
      <span class="lbl">Number:</span><span class="val">${escapeHtml(number)}</span>
    </div>

    <!-- Date 區塊: 蓋掉 SVG label, 自己重畫 -->
    <div class="block" style="left:230px;top:200px;height:24px;padding:0 10px;">
      <span class="lbl">Date:</span><span class="val">${escapeHtml(travelPeriod)}</span>
    </div>

    <!-- 單行 item (PRICE/AMOUNT 不放 NT$, 跟 Canva 風格一致) -->
    ${itemName ? `<div class="items-row">
      <div class="col-item">${escapeHtml(itemName)}</div>
      <div class="col-price">${itemPrice > 0 ? Math.round(itemPrice).toLocaleString("en-US") : ""}</div>
      <div class="col-qty">${itemQty > 0 ? itemQty : ""}</div>
      <div class="col-amount">${itemAmount > 0 ? Math.round(itemAmount).toLocaleString("en-US") : ""}</div>
    </div>` : ""}

    <!-- Total 區塊 (label 左, 金額靠右, 與 Deposit 右邊對齊) -->
    <div class="block" style="left:265px;top:570px;height:24px;padding:0 10px;width:155px;justify-content:space-between;">
      <span class="lbl">Total</span><span class="val">${escapeHtml(totalStr)}</span>
    </div>

    <!-- Deposit 區塊 (蓋掉 Deposit 標籤 + 下一行 50% 標籤, label 左金額右) -->
    <div class="block" style="left:265px;top:610px;height:32px;padding:0 10px;width:155px;justify-content:space-between;">
      <span class="lbl">Deposit 50%</span><span class="val">${escapeHtml(totalNum > 0 ? fmtMoney(totalNum * 0.5) : "")}</span>
    </div>

    <!-- To: (蓋掉 SVG label, 拉寬到綠帶左緣) -->
    <div class="block green" style="left:440px;top:250px;height:24px;padding:0 15px;">
      <span class="lbl">To:</span><span class="val">${escapeHtml(customer)}</span>
    </div>

    <!-- Due Date: (label + 日期換行) -->
    <div class="block green" style="left:440px;top:380px;padding:6px 15px;flex-direction:column;align-items:flex-start;gap:2px;line-height:18px;">
      <span class="lbl">Due Date:</span>
      <span class="val">${escapeHtml(dueDate)}</span>
    </div>
  </div>

<script>
async function downloadPng() {
  const btn = document.getElementById('dl-btn');
  const page = document.getElementById('quotation-page');
  btn.disabled = true;
  btn.textContent = '產生中...';
  try {
    const bg = page.querySelector('img.bg');
    if (bg && !bg.complete) await new Promise(r => bg.addEventListener('load', r, { once: true }));
    const canvas = await html2canvas(page, { scale: 3, useCORS: true, backgroundColor: null, logging: false });
    canvas.toBlob((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const today = new Date().toISOString().slice(0, 10);
      a.download = 'elnido-quotation-' + today + '.png';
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
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
