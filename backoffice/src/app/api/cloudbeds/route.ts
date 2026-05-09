import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const dbSchema = (process.env.NEXT_PUBLIC_DB_SCHEMA || "public") as "public" | "dev";

function getSupabase() {
  return createClient(supabaseUrl, supabaseServiceKey, { db: { schema: dbSchema } });
}

let cachedHotels: { propertyID: string; propertyName: string }[] | null = null;

function getCloudbedsConfig() {
  const apiKey = process.env.CLOUDBEDS_API_KEY;
  const baseUrl = process.env.CLOUDBEDS_BASE_URL || "https://hotels.cloudbeds.com/api/v1.2";
  if (!apiKey) return null;
  return { apiKey, baseUrl };
}

/** Fetch all hotels via getHotels, cached in memory */
async function getHotels(apiKey: string, baseUrl: string): Promise<{ propertyID: string; propertyName: string }[]> {
  if (cachedHotels) return cachedHotels;
  try {
    const res = await fetch(`${baseUrl}/getHotels`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    });
    const data = await res.json();
    if (data.success && data.data?.length > 0) {
      const hotels = data.data.map((h: any) => ({ propertyID: String(h.propertyID), propertyName: h.propertyName }));
      cachedHotels = hotels;
      return hotels;
    }
  } catch {}
  return [];
}

/**
 * Try each hotel until we find the reservation.
 * Returns the reservation data + propertyId + propertyName.
 */
async function findReservation(
  baseUrl: string, apiKey: string, reservationId: string,
  hotels: { propertyID: string; propertyName: string }[]
): Promise<{ success: boolean; data?: any; propertyId?: string; propertyName?: string; message?: string }> {
  const headers = { Authorization: `Bearer ${apiKey}`, Accept: "application/json" };
  for (const h of hotels) {
    try {
      const res = await fetch(
        `${baseUrl}/getReservation?propertyID=${h.propertyID}&reservationID=${reservationId}`,
        { headers }
      );
      const data = await res.json();
      if (data.success) return { success: true, data: data.data, propertyId: h.propertyID, propertyName: h.propertyName };
    } catch {}
  }
  return { success: false, message: "Reservation not found in any property" };
}

// GET /api/cloudbeds?action=getReservation&reservationId=xxx
// GET /api/cloudbeds?action=searchReservations&query=xxx
// GET /api/cloudbeds?action=getConfig
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get("action");

  const config = getCloudbedsConfig();

  if (action === "getConfig") {
    return NextResponse.json({ configured: !!config });
  }

  if (!config) {
    return NextResponse.json(
      { error: "Cloudbeds not configured. Set CLOUDBEDS_API_KEY environment variable." },
      { status: 400 }
    );
  }

  const hotels = await getHotels(config.apiKey, config.baseUrl);

  try {
    if (action === "getReservation") {
      const reservationId = searchParams.get("reservationId");
      if (!reservationId) {
        return NextResponse.json({ error: "reservationId required" }, { status: 400 });
      }
      const result = await findReservation(config.baseUrl, config.apiKey, reservationId, hotels);
      if (!result.success) {
        return NextResponse.json({ error: result.message || "Failed to fetch reservation" }, { status: 400 });
      }
      return NextResponse.json(result.data);
    }

    if (action === "listHotels") {
      // 給 admin UI 設定 hotel_properties.cloudbeds_property_id 用
      return NextResponse.json(hotels);
    }

    if (action === "listRoomTypes") {
      // 給 admin UI 設定 hotel_room_types.cloudbeds_room_type_id 用
      const propertyID = searchParams.get("propertyID");
      if (!propertyID) {
        return NextResponse.json({ error: "propertyID required" }, { status: 400 });
      }
      const headers = { Authorization: `Bearer ${config.apiKey}`, Accept: "application/json" };
      try {
        const res = await fetch(`${config.baseUrl}/getRoomTypes?propertyID=${propertyID}`, { headers });
        const data = await res.json();
        if (data.success && Array.isArray(data.data)) {
          return NextResponse.json(
            data.data.map((r: { roomTypeID: string | number; roomTypeName: string; maxGuests?: number }) => ({
              roomTypeID: String(r.roomTypeID),
              roomTypeName: r.roomTypeName,
              maxGuests: r.maxGuests,
            })),
          );
        }
      } catch {}
      return NextResponse.json([]);
    }

    if (action === "listRatePlans") {
      // 給 admin UI 設定 hotel_room_types.cloudbeds_rate_plan_id 用.
      // /getRatePlans 強制要 startDate/endDate, 這裡用 today + 1 day 當 placeholder.
      const propertyID = searchParams.get("propertyID");
      if (!propertyID) {
        return NextResponse.json({ error: "propertyID required" }, { status: 400 });
      }
      const today = new Date().toISOString().slice(0, 10);
      const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
      const headers = { Authorization: `Bearer ${config.apiKey}`, Accept: "application/json" };
      try {
        const res = await fetch(
          `${config.baseUrl}/getRatePlans?propertyID=${propertyID}&startDate=${today}&endDate=${tomorrow}`,
          { headers },
        );
        const data = await res.json();
        if (data.success && Array.isArray(data.data)) {
          // 同 ratePlanID 在多 roomType 會重複, 去重保留 name
          const map = new Map<string, { ratePlanID: string; ratePlanNamePublic: string; ratePlanNamePrivate?: string }>();
          for (const r of data.data as Array<{ ratePlanID?: string | number | null; ratePlanNamePublic?: string; ratePlanNamePrivate?: string }>) {
            if (r.ratePlanID == null || !r.ratePlanNamePublic) continue;
            const id = String(r.ratePlanID);
            if (!map.has(id)) {
              map.set(id, {
                ratePlanID: id,
                ratePlanNamePublic: r.ratePlanNamePublic,
                ratePlanNamePrivate: r.ratePlanNamePrivate,
              });
            }
          }
          return NextResponse.json(Array.from(map.values()));
        }
      } catch {}
      return NextResponse.json([]);
    }

    if (action === "searchReservations") {
      const query = searchParams.get("query") || "";
      const checkInFrom = searchParams.get("checkInFrom") || "";
      const checkInTo = searchParams.get("checkInTo") || "";
      const headers = { Authorization: `Bearer ${config.apiKey}`, Accept: "application/json" };

      const allResults: any[] = [];
      for (const h of hotels) {
        const params = new URLSearchParams();
        params.set("propertyID", h.propertyID);
        if (query) params.set("keyword", query);
        if (checkInFrom) params.set("checkInFrom", checkInFrom);
        if (checkInTo) params.set("checkInTo", checkInTo);
        params.set("pageNumber", "1");
        params.set("pageSize", "50");

        try {
          const res = await fetch(`${config.baseUrl}/getReservations?${params}`, { headers });
          const data = await res.json();
          if (data.success && data.data) {
            allResults.push(...(Array.isArray(data.data) ? data.data : []));
          }
        } catch {}
      }
      return NextResponse.json(allResults);
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Cloudbeds API error" }, { status: 500 });
  }
}

// POST /api/cloudbeds  { action: "syncReservation", reservationId, hotelReservationId }
export async function POST(request: NextRequest) {
  const body = await request.json();
  const { action } = body;

  const config = getCloudbedsConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Cloudbeds not configured. Set CLOUDBEDS_API_KEY environment variable." },
      { status: 400 }
    );
  }

  const supabase = getSupabase();
  const hotels = await getHotels(config.apiKey, config.baseUrl);

  if (action === "syncReservation") {
    const { reservationId, hotelReservationId } = body;
    if (!reservationId || !hotelReservationId) {
      return NextResponse.json({ error: "reservationId and hotelReservationId required" }, { status: 400 });
    }

    try {
      const result = await findReservation(config.baseUrl, config.apiKey, reservationId, hotels);
      if (!result.success) {
        return NextResponse.json({ error: result.message || "Sync failed" }, { status: 400 });
      }

      // Inject propertyName into reservation_data for display
      const resData = { ...result.data, propertyName: result.propertyName };

      const { error } = await supabase
        .from("hotel_reservations")
        .update({
          reservation_data: resData,
          property_id: result.propertyId,
          last_synced_at: new Date().toISOString(),
        })
        .eq("id", hotelReservationId);

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }

      return NextResponse.json({ success: true, data: resData, propertyId: result.propertyId });
    } catch (err: any) {
      return NextResponse.json({ error: err.message }, { status: 500 });
    }
  }

  if (action === "syncAll") {
    const { bookingId } = body;
    if (!bookingId) {
      return NextResponse.json({ error: "bookingId required" }, { status: 400 });
    }

    const { data: reservations } = await supabase
      .from("hotel_reservations")
      .select("id, cloudbed_reservation_id, property_id")
      .eq("booking_id", bookingId);

    if (!reservations || reservations.length === 0) {
      return NextResponse.json({ error: "No reservations to sync" }, { status: 400 });
    }

    const results = [];
    for (const r of reservations) {
      try {
        // If we already know the propertyId, search that one first
        const searchHotels = r.property_id
          ? [hotels.find((h) => h.propertyID === r.property_id)!, ...hotels.filter((h) => h.propertyID !== r.property_id)].filter(Boolean)
          : hotels;
        const result = await findReservation(config.baseUrl, config.apiKey, r.cloudbed_reservation_id, searchHotels);

        if (result.success) {
          const resData = { ...result.data, propertyName: result.propertyName };
          await supabase
            .from("hotel_reservations")
            .update({
              reservation_data: resData,
              property_id: result.propertyId,
              last_synced_at: new Date().toISOString(),
            })
            .eq("id", r.id);
          results.push({ id: r.id, success: true });
        } else {
          results.push({ id: r.id, success: false, error: result.message });
        }
      } catch (err: any) {
        results.push({ id: r.id, success: false, error: err.message });
      }
    }

    return NextResponse.json({ results });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
