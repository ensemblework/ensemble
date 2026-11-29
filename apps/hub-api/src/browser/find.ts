/** `browser_find`: the snapshot lines a query names, each with the element it sits in (the card or row a price is in). */
export function findInSnapshot(snapshot: string, query: string, max = 40): { lines: string[]; total: number } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = snapshot.split("\n");
  const lines: string[] = [];
  let total = 0;
  if (!words.length) return { lines, total };
  for (const [index, row] of rows.entries()) {
    const lower = row.toLowerCase();
    if (!words.every((word) => lower.includes(word))) continue;
    total += 1;
    if (lines.length >= max) continue;
    const indent = /^\s*/.exec(row)![0].length;
    let parent = "";
    for (let up = index - 1; up >= 0 && up >= index - 30; up -= 1) {
      const above = rows[up]!;
      if (/^\s*/.exec(above)![0].length < indent && /\[ref=/.test(above)) {
        parent = above.trim();
        break;
      }
    }
    lines.push(parent ? `${row.trim()}    (in: ${parent.slice(0, 120)})` : row.trim());
  }
  return { lines, total };
}
