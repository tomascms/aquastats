/** Taper option bar: signed gain over keeping the load; a worse option reads as a loss, never as a gain. */
export function taperBar(freshness: number, none: number, scale: number): { gain: number; loss: boolean; widthPct: number } {
  const gain = freshness - none;
  return { gain, loss: gain < 0, widthPct: Math.max(2, (Math.abs(gain) / scale) * 100) };
}
