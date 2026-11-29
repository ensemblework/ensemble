/**
 * Where a new reference line starts: halfway up what the chart draws and at its middle X, so it lands on
 * the chart's own scale. A loop, not `Math.min(...values)`: a large table has more values than a call takes.
 */
export function lineStart(series: Array<{ points: Array<{ x: string | number; y: number | null }> }>): { x: string | number; y: number } | null {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const item of series) {
    for (const point of item.points) {
      if (typeof point.y !== "number" || !Number.isFinite(point.y)) continue;
      if (point.y < low) low = point.y;
      if (point.y > high) high = point.y;
    }
  }
  if (low > high) return null;
  const first = series[0]?.points ?? [];
  return { y: Number(((low + high) / 2).toPrecision(3)), x: first[Math.floor(first.length / 2)]?.x ?? 0 };
}
