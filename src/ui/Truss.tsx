// A thin bridge truss (two rails with a zigzag between them): the one bridge detail, used on the hold-up card and
// the recap only. Decorative.
export function Truss({ class: cls = '' }: { class?: string }) {
  const zig = Array.from({ length: 13 }, (_, i) => `${i * 10},${i % 2 ? 2 : 14}`).join(' ');
  return (
    <svg class={`truss ${cls}`} viewBox="0 0 120 16" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path d="M0 2H120M0 14H120" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" />
      <polyline points={zig} fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" />
    </svg>
  );
}
