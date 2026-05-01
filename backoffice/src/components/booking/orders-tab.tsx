"use client";

import { GuestsSection } from "./sections/guests-section";
import { FlightsSection } from "./sections/flights-section";
import { HotelSection } from "./sections/hotel-section";
import { ItemsSection } from "./sections/items-section";
import type { BookingData } from "@/app/(app)/bookings/[id]/page";

interface Props {
  booking: BookingData;
  onRefresh: () => void;
}

export function OrdersTab({ booking, onRefresh }: Props) {
  // Group 日期已經跟主 fetch 一起撈進來 (booking.groups), 不再額外 fetch
  return (
    <div className="space-y-6">
      <GuestsSection bookingId={booking.id} />
      <FlightsSection
        bookingId={booking.id}
        startDate={booking.start_date}
        endDate={booking.end_date}
        groupStartDate={booking.groups?.start_date}
        groupEndDate={booking.groups?.end_date}
      />
      <HotelSection
        bookingId={booking.id}
        onChange={onRefresh}
        bookingStartDate={booking.start_date}
        bookingEndDate={booking.end_date}
      />
      <ItemsSection booking={booking} />
    </div>
  );
}
