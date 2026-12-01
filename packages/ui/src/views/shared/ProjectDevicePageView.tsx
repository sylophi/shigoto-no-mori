import type { ReactNode } from "react";
import { PageHeaderView } from "./PageHeaderView.tsx";
import { TerrierPawView } from "./TerrierPawView.tsx";

export function ProjectDevicePageView({
  projectName,
  title,
  parent,
  tabs,
  terrier,
  chip,
  showAllDevices,
  body,
  allDevices,
}: {
  projectName: string;
  title: string;
  parent?: { label: string; onOpen: () => void };
  tabs?: ReactNode;
  // A terrier-sourced project can't be removed, and nothing else tells it
  // apart from a registered one.
  terrier: boolean;
  chip?: ReactNode;
  // The device's body stays mounted, so a form's unsaved edits survive the
  // visit.
  showAllDevices: boolean;
  body: ReactNode;
  allDevices?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col">
      <PageHeaderView
        eyebrow={
          parent ? (
            <>
              {projectName}
              <span aria-hidden className="mx-1.5 text-muted-foreground/40">
                /
              </span>
              <button
                type="button"
                onClick={parent.onOpen}
                className="-mx-1 rounded px-1 transition-colors hover:bg-accent hover:text-foreground"
              >
                {parent.label}
              </button>
            </>
          ) : (
            projectName
          )
        }
        title={title}
        tabs={tabs}
        trailing={
          <>
            {terrier && <TerrierPawView className="size-4" />}
            {chip}
          </>
        }
      />
      <div className={showAllDevices ? "hidden" : "contents"}>{body}</div>
      {showAllDevices && allDevices}
    </div>
  );
}
