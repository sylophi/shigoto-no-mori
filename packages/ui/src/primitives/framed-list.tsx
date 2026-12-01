import type { ReactNode } from "react";

export function FramedList({ children }: { children: ReactNode }) {
  return (
    <div
      data-slot="frame"
      className="divide-y divide-border overflow-hidden rounded-md border border-border"
    >
      {children}
    </div>
  );
}
