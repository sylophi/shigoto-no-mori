// The inner grid hangs a pixel past the frame's right and bottom, so the last
// rules hide under its border. The column floor is a spacing step, not a rem,
// so it grows with the phone layout's scale.
export function ScriptListView({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-slot="frame"
      className="overflow-hidden rounded-md border border-border"
    >
      <div className="-mr-px -mb-px grid grid-cols-[repeat(auto-fill,minmax(min(--spacing(56),100%),1fr))] *:border-r *:border-b *:border-border">
        {children}
      </div>
    </div>
  );
}
