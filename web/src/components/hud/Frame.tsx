// HUD frame: hairline border with corner brackets and edge ticks, drawn over a
// full-bleed scene. Purely decorative (aria-hidden) and pointer-transparent.

export function HudFrame({ className = "" }: { className?: string }) {
  const corner = "absolute h-4 w-4 border-ink/50";
  return (
    <div aria-hidden className={`pointer-events-none absolute inset-3 sm:inset-5 ${className}`}>
      <div className="absolute inset-0 border border-line" />
      <span className={`${corner} -left-px -top-px border-l border-t`} />
      <span className={`${corner} -right-px -top-px border-r border-t`} />
      <span className={`${corner} -bottom-px -left-px border-b border-l`} />
      <span className={`${corner} -bottom-px -right-px border-b border-r`} />
      {/* Edge ticks, every 10% along the top and bottom. */}
      <div className="absolute inset-x-0 top-0 flex justify-between px-[10%]">
        {Array.from({ length: 9 }).map((_, i) => (
          <span key={i} className="h-1.5 w-px bg-line-strong" />
        ))}
      </div>
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between px-[10%]">
        {Array.from({ length: 9 }).map((_, i) => (
          <span key={i} className="h-1.5 w-px bg-line-strong" />
        ))}
      </div>
    </div>
  );
}
