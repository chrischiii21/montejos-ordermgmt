// Dec 24 and Dec 31: the shop runs these two days its own way, so nothing is completed by the clock.
// An order for these days stays open until someone marks it delivered (Live Kitchen → Ready).
// Every place that treats "the delivery time has passed" as Completed must check this first.
const MANUAL_DAYS = ['12-24', '12-31'];

/** deliveryDateTime is "YYYY-MM-DDTHH:MM" or "YYYY-MM-DD HH:MM" (PHT). */
export function isManualDay(deliveryDateTime: string | null | undefined): boolean {
	return MANUAL_DAYS.includes((deliveryDateTime || '').slice(5, 10));
}
