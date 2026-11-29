/** This computer's time zone (IANA), for the times Brokerage shows and schedules. */
export const zoneHere = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
