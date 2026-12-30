export function Tabs<T extends string>({
  label,
  tabs,
  tab,
  onTab,
}: {
  label: string;
  tabs: readonly { id: T; label: string }[];
  tab: T;
  onTab: (tab: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-line/70 p-1"
    >
      {tabs.map(({ id, label }) => (
        <button
          key={id}
          aria-pressed={tab === id}
          className={`min-h-11 rounded-lg text-sm font-semibold ${tab === id ? "bg-ink text-paper" : "hover:bg-sage/70"}`}
          onClick={() => onTab(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
