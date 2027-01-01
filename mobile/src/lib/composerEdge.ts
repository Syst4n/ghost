/** The sticky container ends "lift" points above the screen. The field ends an
 * additional safe-area padding above that. Move both with the same keyboard transform. */
export function composerEdge(inset: number, lift: number) {
  const paddingBottom = Math.max(inset, 10)
  return { paddingBottom, backdrop: { bottom: -lift, height: lift + paddingBottom } }
}

/** Join the two lower quarter circles at the flat bottom of the glass field.
 * The field grows upwards, so the path depends on its radius and never on text height. */
export function composerContour(width: number, inset: number, radius: number, depth: number) {
  const arc = 'A ' + radius + ' ' + radius + ' 0 0 0 '
  const height = depth + radius
  const path = [
    'M 0 0 H ' + inset,
    arc + (inset + radius) + ' ' + radius,
    'H ' + (width - inset - radius),
    arc + (width - inset) + ' 0',
    'H ' + width + ' V ' + height + ' H 0 Z',
  ].join(' ')
  return { height, path }
}
