// Polling is gated on the tab being visible, not on the time of day. A
// wall-clock window (the old 9 AM–9 PM) silently froze every live game that
// ran past 9 PM local — primetime NBA/NFL, West Coast MLB, late kickoffs —
// while a hidden tab has no reason to poll at all.
export function isTabVisible() {
  return typeof document === 'undefined' || document.visibilityState === 'visible'
}
