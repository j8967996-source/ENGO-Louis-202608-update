import { NextRequest, NextResponse } from "next/server";

/**
 * 臨時測試 endpoint: 驗證 Cloudbeds 能否回傳 El Nido Go 專屬價格
 *
 * 用法:
 *   GET /api/cloudbeds/test-rates?action=hotels
 *     列出所有 property (拿 propertyID)
 *
 *   GET /api/cloudbeds/test-rates?action=ratePlans&propertyID=xxx
 *     列出該 property 所有 rate plans (找 "El Nido Go")
 *
 *   GET /api/cloudbeds/test-rates?action=ratePlans&propertyID=xxx&startDate=2026-05-09&endDate=2026-05-10
 *     列出 rate plans 含日期區間的明細價格
 *
 *   GET /api/cloudbeds/test-rates?action=availability&propertyID=xxx&startDate=2026-05-09&endDate=2026-05-10
 *     回傳每個房型 + 每個 rate plan 的可訂庫存與價格 (對應截圖那個畫面)
 *
 *   GET /api/cloudbeds/test-rates?action=availability&propertyID=xxx&startDate=...&endDate=...&ratePlanID=xxx
 *     只看單一 rate plan (例如 El Nido Go) 的價格
 *
 *   GET /api/cloudbeds/test-rates?action=elnidogo&propertyID=xxx&startDate=...&endDate=...
 *     自動找出 name 含 "el nido go" 的 ratePlan, 撈該 rate plan 的房型 + 價格
 */

function getConfig() {
  const apiKey = process.env.CLOUDBEDS_API_KEY;
  const baseUrl = process.env.CLOUDBEDS_BASE_URL || "https://hotels.cloudbeds.com/api/v1.2";
  if (!apiKey) return null;
  return { apiKey, baseUrl };
}

async function callCloudbeds(
  baseUrl: string,
  apiKey: string,
  path: string,
  params: Record<string, string>,
) {
  const qs = new URLSearchParams(params);
  const url = `${baseUrl}/${path}${qs.toString() ? `?${qs}` : ""}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  });
  const data = await res.json().catch(() => ({ raw: "non-json response" }));
  return { _debug: { url, status: res.status }, ...data };
}

export async function GET(request: NextRequest) {
  const config = getConfig();
  if (!config) {
    return NextResponse.json(
      { error: "CLOUDBEDS_API_KEY not set in env" },
      { status: 400 },
    );
  }

  const { searchParams } = new URL(request.url);
  const action = searchParams.get("action") || "hotels";

  try {
    if (action === "hotels") {
      const r = await callCloudbeds(config.baseUrl, config.apiKey, "getHotels", {});
      return NextResponse.json(r);
    }

    const propertyID = searchParams.get("propertyID");
    if (!propertyID) {
      return NextResponse.json(
        { error: "propertyID required for this action" },
        { status: 400 },
      );
    }

    if (action === "ratePlans") {
      const startDate = searchParams.get("startDate");
      const endDate = searchParams.get("endDate");
      if (!startDate || !endDate) {
        return NextResponse.json(
          { error: "startDate and endDate required (YYYY-MM-DD) — Cloudbeds enforces this" },
          { status: 400 },
        );
      }
      const params: Record<string, string> = {
        propertyID,
        startDate,
        endDate,
        detailedRates: "true",
      };
      const r = await callCloudbeds(config.baseUrl, config.apiKey, "getRatePlans", params);
      return NextResponse.json(r);
    }

    // Same endpoint without detailedRates — Cloudbeds usually returns rate plan METADATA (incl. name) here
    if (action === "ratePlansBare") {
      const startDate = searchParams.get("startDate");
      const endDate = searchParams.get("endDate");
      if (!startDate || !endDate) {
        return NextResponse.json(
          { error: "startDate and endDate required (YYYY-MM-DD)" },
          { status: 400 },
        );
      }
      const r = await callCloudbeds(config.baseUrl, config.apiKey, "getRatePlans", {
        propertyID,
        startDate,
        endDate,
      });
      // Show first 3 raw entries + all distinct names extracted
      const data: any[] = Array.isArray(r.data) ? r.data : [];
      return NextResponse.json({
        _debug: r._debug,
        success: r.success,
        totalEntries: data.length,
        firstRawEntry: data[0] || null,
        allKeysOfFirstEntry: data[0] ? Object.keys(data[0]) : [],
        sample: data.slice(0, 5),
      });
    }

    if (action === "availability") {
      const startDate = searchParams.get("startDate");
      const endDate = searchParams.get("endDate");
      if (!startDate || !endDate) {
        return NextResponse.json(
          { error: "startDate and endDate required (YYYY-MM-DD)" },
          { status: 400 },
        );
      }
      const params: Record<string, string> = { propertyID, startDate, endDate };
      const adults = searchParams.get("adults");
      const children = searchParams.get("children");
      const ratePlanID = searchParams.get("ratePlanID");
      const rooms = searchParams.get("rooms");
      if (adults) params.adults = adults;
      if (children) params.children = children;
      if (ratePlanID) params.ratePlanID = ratePlanID;
      if (rooms) params.rooms = rooms;
      const r = await callCloudbeds(
        config.baseUrl,
        config.apiKey,
        "getAvailableRoomTypes",
        params,
      );
      return NextResponse.json(r);
    }

    if (action === "elnidogo" || action === "groupByRatePlan") {
      const startDate = searchParams.get("startDate");
      const endDate = searchParams.get("endDate");
      const sourceName = searchParams.get("sourceName") || "el nido go";
      if (!startDate || !endDate) {
        return NextResponse.json(
          { error: "startDate and endDate required (YYYY-MM-DD)" },
          { status: 400 },
        );
      }

      const ratePlansRes = await callCloudbeds(
        config.baseUrl,
        config.apiKey,
        "getRatePlans",
        { propertyID, startDate, endDate, detailedRates: "true" },
      );

      const allEntries: any[] = Array.isArray(ratePlansRes.data) ? ratePlansRes.data : [];

      // Filter by ratePlanNamePublic / ratePlanNamePrivate (case-insensitive contains)
      const needle = sourceName.toLowerCase();
      const matched = allEntries.filter((e: any) => {
        const pub = String(e.ratePlanNamePublic || "").toLowerCase();
        const priv = String(e.ratePlanNamePrivate || "").toLowerCase();
        return pub.includes(needle) || priv.includes(needle);
      });

      // Group matched entries by ratePlanID
      const grouped = new Map<string, {
        ratePlanID: string | number;
        ratePlanNamePublic: string;
        ratePlanNamePrivate: string;
        rooms: Array<{ roomTypeID: number; roomTypeName: string; roomRate: number; roomsAvailable: number }>;
      }>();
      for (const e of matched) {
        const key = String(e.ratePlanID);
        if (!grouped.has(key)) {
          grouped.set(key, {
            ratePlanID: e.ratePlanID,
            ratePlanNamePublic: e.ratePlanNamePublic,
            ratePlanNamePrivate: e.ratePlanNamePrivate,
            rooms: [],
          });
        }
        grouped.get(key)!.rooms.push({
          roomTypeID: e.roomTypeID,
          roomTypeName: e.roomTypeName,
          roomRate: e.roomRate,
          roomsAvailable: e.roomsAvailable,
        });
      }

      const result = Array.from(grouped.values());

      // Build a flat "best price per room type" view — for AI quoting use case
      const bestPriceByRoomType = new Map<number, { roomTypeID: number; roomTypeName: string; roomRate: number; ratePlanID: string | number; roomsAvailable: number }>();
      for (const g of result) {
        for (const r of g.rooms) {
          const existing = bestPriceByRoomType.get(r.roomTypeID);
          if (!existing || r.roomRate < existing.roomRate) {
            bestPriceByRoomType.set(r.roomTypeID, {
              roomTypeID: r.roomTypeID,
              roomTypeName: r.roomTypeName,
              roomRate: r.roomRate,
              ratePlanID: g.ratePlanID,
              roomsAvailable: r.roomsAvailable,
            });
          }
        }
      }

      return NextResponse.json({
        sourceName,
        totalEntries: allEntries.length,
        matchedEntries: matched.length,
        ratePlanGroups: result,
        bestPriceByRoomType: Array.from(bestPriceByRoomType.values()),
        _debug: ratePlansRes._debug,
      });
    }

    return NextResponse.json(
      {
        error: "Unknown action",
        validActions: ["hotels", "ratePlans", "availability", "elnidogo"],
      },
      { status: 400 },
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Cloudbeds API error", stack: err.stack },
      { status: 500 },
    );
  }
}
