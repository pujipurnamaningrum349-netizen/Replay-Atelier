// Convert a boundary in the original list to the final index after removing the source.
export function insertIndex(from, target, after) {
  const boundary = target + Number(after);
  return boundary - Number(from < boundary);
}

export function dropAfter(event, horizontal = false, node = event.currentTarget) {
  const rect = node.getBoundingClientRect();
  return horizontal ? event.clientX >= rect.left + rect.width / 2
                    : event.clientY >= rect.top + rect.height / 2;
}

// Include the gutter and the empty space after the last card on a wrapped row.
export function nearestCard(container, x, y) {
  let best = null, distance = Infinity;
  for (const child of container.children) {
    const r = child.getBoundingClientRect();
    const dx = Math.max(r.left-x,0,x-r.right);
    const dy = Math.max(r.top-y,0,y-r.bottom);
    const d = dy*10000+dx;
    if (d < distance) { best=child; distance=d; }
    if (d===0) break;
  }
  return best;
}
