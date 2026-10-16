/** Shown for the moment a lazily loaded page's code is downloading. */
export function PageFallback({ inline = false }: { inline?: boolean }) {
  return (
    <div role="status" className={`flex items-center justify-center text-sm text-muted ${inline ? "py-24" : "min-h-screen bg-canvas"}`}>
      Loading…
    </div>
  );
}
