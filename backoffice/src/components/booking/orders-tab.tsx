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
  // Effective stay range: 客人有可能因 flight 提前到/延後走, 此時代訂房可能落在 booking 日期之外
  // → 取 flight 最早/最晚日期跟 booking 範圍合併, 讓 hotel-section 用來判斷 stay 是否真的越界
  const flightDates = (booking.flights || [])
    .map((f) => f.flight_time?.slice(0, 10))
    .filter((d): d is string => !!d);
  const earliestFlight = flightDates.length ? flightDates.reduce((a, b) => (a < b ? a : b)) : null;
  const latestFlight = flightDates.length ? flightDates.reduce((a, b) => (a > b ? a : b)) : null;
  const validStartDate =
    earliestFlight && earliestFlight < booking.start_date ? earliestFlight : booking.start_date;
  const validEndDate =
    latestFlight && latestFlight > booking.end_date ? latestFlight : booking.end_date;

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
        validStartDate={validStartDate}
        validEndDate={validEndDate}
      />
      <ItemsSection booking={booking} />
    </div>
  );
}
