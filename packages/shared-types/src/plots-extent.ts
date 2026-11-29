/**
 * The smallest and largest of many numbers, as `Math.min` and `Math.max` give them (Infinity and
 * -Infinity when there are none, NaN when one is NaN). A loop, not `Math.min(...values)`: a table can
 * hold far more values (200,000 rows × 12 series) than one call takes as arguments, and spreading
 * them throws a RangeError instead of drawing.
 */
export function minOf(values: ArrayLike<number>): number {
  let low = Number.POSITIVE_INFINITY;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]!;
    if (Number.isNaN(value)) return Number.NaN;
    if (value < low) low = value;
  }
  return low;
}

export function maxOf(values: ArrayLike<number>): number {
  let high = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]!;
    if (Number.isNaN(value)) return Number.NaN;
    if (value > high) high = value;
  }
  return high;
}
