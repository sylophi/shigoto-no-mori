import type React from "react";
import { PageHeaderView } from "./PageHeaderView.tsx";

export const PAGE_BODY = "min-h-0 flex-1 overflow-y-auto p-6 phone:p-4";

export function PageShellView({
  page,
  eyebrow,
  title,
  watermark,
  children,
}: {
  page?: string;
  eyebrow: React.ReactNode;
  title: React.ReactNode;
  watermark: string;
  children: React.ReactNode;
}) {
  return (
    <div data-doubutsu-page={page} className="flex h-full flex-col">
      <PageHeaderView eyebrow={eyebrow} title={title} watermark={watermark} />
      <div className={PAGE_BODY}>
        <div className="flex flex-col gap-6">{children}</div>
      </div>
    </div>
  );
}
