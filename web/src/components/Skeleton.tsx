export function Skeleton({ h = 16, w = '100%', style }: { h?: number; w?: number | string; style?: React.CSSProperties }) {
  return <div className="skel" style={{ height: h, width: w, ...style }} />;
}
export function SkeletonBlock() {
  return (
    <div className="stack-4" aria-hidden="true">
      <Skeleton h={40} w="40%" />
      <Skeleton h={90} />
      <Skeleton h={90} />
      <Skeleton h={90} />
    </div>
  );
}
