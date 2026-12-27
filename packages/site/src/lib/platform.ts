/** Which desktop system the browser says it is on. It reads what the browser already knows and calls nothing.
 *  It never says which chip a Mac has: browsers report "Intel" on Apple silicon too. */
export function detectOs(userAgent: string, touchPoints = 0): "mac" | "windows" | null {
  if (/Android|iPhone|iPad|iPod/.test(userAgent)) return null;
  // An iPad asking for the desktop site calls itself a Mac, but it has a touch screen.
  if (/Macintosh/.test(userAgent)) return touchPoints > 1 ? null : "mac";
  return /Windows/.test(userAgent) ? "windows" : null;
}
