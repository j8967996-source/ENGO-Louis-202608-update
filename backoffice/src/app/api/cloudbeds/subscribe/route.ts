import { NextRequest, NextResponse } from "next/server";

const CLOUDBEDS_EVENTS = [
  { object: "reservation", action: "accommodation_changed" },
  { object: "reservation", action: "dates_changed" },
  { object: "reservation", action: "status_changed" },
];

async function getPropertyIds(apiKey: string, baseUrl: string): Promise<string[]> {
  try {
    const res = await fetch(`${baseUrl}/getHotels`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    });
    const data = await res.json();
    if (data.success && data.data?.length > 0) {
      return data.data.map((h: any) => String(h.propertyID));
    }
  } catch (e) {
    console.error("[cloudbeds/subscribe] getPropertyIds failed:", e);
  }
  return [];
}

/**
 * Subscribe webhooks for all properties.
 * Can be called from API route or directly from instrumentation.
 */
export async function subscribeCloudbeds(webhookUrl: string) {
  const apiKey = process.env.CLOUDBEDS_API_KEY;
  const baseUrl = process.env.CLOUDBEDS_BASE_URL || "https://hotels.cloudbeds.com/api/v1.2";
  if (!apiKey) return { ok: false, error: "CLOUDBEDS_API_KEY not configured" };

  const propertyIds = await getPropertyIds(apiKey, baseUrl);
  if (propertyIds.length === 0) return { ok: false, error: "No properties found" };

  const results = [];

  for (const pid of propertyIds) {
    for (const event of CLOUDBEDS_EVENTS) {
      try {
        // Cloudbeds API v1.2 expects form-urlencoded, not JSON
        const form = new URLSearchParams({
          propertyID: pid,
          endpointUrl: webhookUrl,
          object: event.object,
          action: event.action,
        });
        const res = await fetch(`${baseUrl}/postWebhook`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form.toString(),
        });

        const data = await res.json();
        results.push({
          propertyID: pid,
          event: `${event.object}/${event.action}`,
          success: data.success ?? res.ok,
          message: data.message || null,
        });
      } catch (err: any) {
        results.push({
          propertyID: pid,
          event: `${event.object}/${event.action}`,
          success: false,
          message: err.message,
        });
      }
    }
  }

  return { ok: results.every((r) => r.success), webhookUrl, subscriptions: results };
}

/**
 * POST /api/cloudbeds/subscribe
 * Body: { webhookUrl?: string }
 */
export async function POST(request: NextRequest) {
  const apiKey = process.env.CLOUDBEDS_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "CLOUDBEDS_API_KEY not configured" }, { status: 400 });
  }

  const body = await request.json().catch(() => ({}));
  const origin = request.headers.get("origin") || request.nextUrl.origin;
  const webhookUrl = body.webhookUrl || `${origin}/api/cloudbeds/webhook`;

  const result = await subscribeCloudbeds(webhookUrl);
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}

/**
 * GET /api/cloudbeds/subscribe
 * List current webhook subscriptions from Cloudbeds.
 */
export async function GET() {
  const apiKey = process.env.CLOUDBEDS_API_KEY;
  const baseUrl = process.env.CLOUDBEDS_BASE_URL || "https://hotels.cloudbeds.com/api/v1.2";
  if (!apiKey) {
    return NextResponse.json({ error: "CLOUDBEDS_API_KEY not configured" }, { status: 400 });
  }

  const propertyIds = await getPropertyIds(apiKey, baseUrl);
  const allWebhooks: any[] = [];

  for (const pid of propertyIds) {
    try {
      const res = await fetch(`${baseUrl}/getWebhooks?propertyID=${pid}`, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      });
      const data = await res.json();
      if (data.success && data.data) {
        allWebhooks.push(...(Array.isArray(data.data) ? data.data : [data.data]));
      }
    } catch (e) {
      console.error(`[cloudbeds/subscribe] getWebhooks failed for property ${pid}:`, e);
    }
  }

  return NextResponse.json({ success: true, data: allWebhooks });
}
