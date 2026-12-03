// A bridge across the top of Today: a deck, two towers and the cables between them, in gold. Decorative only.
export function BridgeSilhouette() {
  // Three spans of cable: a dip between the towers, half dips out to each bank.
  const cable = 'M0 10 Q30 38 60 6 Q120 46 180 6 Q210 38 240 10';
  const hangers = Array.from({ length: 23 }, (_, i) => 10 + i * 10).filter((x) => x !== 60 && x !== 180);
  const yAt = (x: number) => {
    // The same curves as `cable`, solved for y at x (quadratic Béziers, evenly spaced in x).
    const seg = x < 60 ? [0, 10, 30, 38, 60, 6] : x < 180 ? [60, 6, 120, 46, 180, 6] : [180, 6, 210, 38, 240, 10];
    const [x0, y0, , cy, x1, y1] = seg as [number, number, number, number, number, number];
    const t = (x - x0) / (x1 - x0);
    return (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * cy + t * t * y1;
  };
  return (
    <svg class="bridge-silhouette" viewBox="0 0 240 56" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" stroke-linecap="round" vector-effect="non-scaling-stroke">
        <path d={cable} stroke-width="2" vector-effect="non-scaling-stroke" />
        {hangers.map((x) => (
          <path key={x} d={`M${x} ${yAt(x).toFixed(1)}V48`} stroke-width="1" vector-effect="non-scaling-stroke" />
        ))}
        <path d="M60 0V56M180 0V56" stroke-width="4" vector-effect="non-scaling-stroke" />
        <path d="M0 48H240" stroke-width="3" vector-effect="non-scaling-stroke" />
      </g>
    </svg>
  );
}
