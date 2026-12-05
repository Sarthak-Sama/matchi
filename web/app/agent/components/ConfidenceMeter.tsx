export function ConfidenceMeter({ steps, caption }: { steps: number; caption: string }) {
  return (
    <div className="mt-3 text-[11px] text-ink-muted">
      <p>How well I know you</p>
      <div className="mt-1.5 flex items-center gap-2">
        <span role="img" aria-label={`${steps} of 5`} className="flex gap-1">
          {[0, 1, 2, 3, 4].map((i) => (
            <span
              key={i}
              className={`h-1 w-2.5 transition-colors duration-300 motion-reduce:transition-none ${i < steps ? "bg-moss" : "bg-line"}`}
            />
          ))}
        </span>
        {caption}
      </div>
    </div>
  );
}
