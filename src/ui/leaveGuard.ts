// A screen with unsaved changes can ask before Back or Escape closes it. One guard at a time: the open screen's.
let guard: (() => boolean) | null = null;

/** Set while there are unsaved changes; the function returns true to go ahead and close. Null clears it. */
export function setLeaveGuard(g: (() => boolean) | null): void {
  guard = g;
}

/** True if the open screen may close now (no guard, or the person said yes). */
export function mayLeave(): boolean {
  return guard ? guard() : true;
}
