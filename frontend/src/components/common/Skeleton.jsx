export default function Skeleton({ className = '' }) {
  return <div className={`animate-pulse rounded-md bg-line/70 motion-reduce:animate-none ${className}`} aria-hidden="true" />
}
