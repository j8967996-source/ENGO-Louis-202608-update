"use client";

import { ItemsSection } from "./sections/items-section";
import type { BookingData } from "@/app/(app)/bookings/[id]/page";

export function QuotationTab({ booking }: { booking: BookingData }) {
  return (
    <div className="space-y-6">
      <ItemsSection booking={booking} />
    </div>
  );
}
