import type { ReactNode } from "react";
import { ChipButton } from "../../primitives/chip-button.tsx";
import { SectionHeading } from "../../primitives/section-heading.tsx";
import { UpdateMark } from "../../primitives/status-dot.tsx";
import { cn } from "../../lib/utils.ts";
import type {
  SettingsSection,
  SettingsSectionLists,
} from "./settingsSections.ts";

export type SettingsPageRow = {
  section: SettingsSection;
  active: boolean;
  onSelect: () => void;
};

export function SettingsSidebarNavView({
  sections,
  activeId,
  controls,
  onSelect,
  account,
  tidy,
}: {
  sections: SettingsSectionLists;
  activeId: string | null;
  controls: (id: string) => string | undefined;
  onSelect: (id: string) => void;
  account: SettingsPageRow | null;
  tidy: SettingsPageRow | null;
}) {
  const row = (section: SettingsSection) => (
    <NavRow
      key={section.id}
      section={section}
      active={activeId === section.id}
      controls={controls(section.id)}
      onSelect={() => onSelect(section.id)}
    />
  );
  return (
    <nav aria-label="Settings sections" className="flex flex-col px-2 pb-2">
      {account && (
        <div className="pt-3">
          <NavRow {...account} />
        </div>
      )}

      <NavGroup label="Client">{sections.client.map(row)}</NavGroup>

      <NavGroup label="Host">
        {sections.host.map(row)}
        {tidy && <NavRow {...tidy} />}
      </NavGroup>
    </nav>
  );
}

export function SettingsSectionChipsView({
  sections,
  activeId,
  controls,
  onSelect,
}: {
  sections: SettingsSectionLists;
  activeId: string;
  controls: (id: string) => string | undefined;
  onSelect: (id: string) => void;
}) {
  const chip = (section: SettingsSection) => {
    const active = activeId === section.id;
    return (
      <ChipButton
        key={section.id}
        aria-current={active ? "true" : undefined}
        aria-controls={controls(section.id)}
        onClick={() => onSelect(section.id)}
        className={cn(
          "max-w-48 shrink-0 py-1.5",
          active && "bg-accent text-foreground",
        )}
      >
        <SectionLabelView section={section} />
      </ChipButton>
    );
  };
  return (
    <nav
      aria-label="Settings sections"
      className="flex shrink-0 [scrollbar-width:none] gap-1.5 overflow-x-auto border-b border-border px-4 py-2"
    >
      {sections.client.map(chip)}
      {sections.host.map(chip)}
    </nav>
  );
}

function SectionLabelView({ section }: { section: SettingsSection }) {
  const Icon = section.icon;
  return (
    <>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{section.label}</span>
      {section.update && <UpdateMark className="ml-auto" />}
    </>
  );
}

function NavGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <SectionHeading className="px-2 pt-3 pb-1 text-3xs text-muted-foreground/80">
        {label}
      </SectionHeading>
      {children}
    </div>
  );
}

function NavRow({
  section,
  active,
  controls,
  onSelect,
}: {
  section: SettingsSection;
  active: boolean;
  controls?: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? "true" : undefined}
      aria-controls={controls}
      onClick={onSelect}
      className={cn(
        "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
        active
          ? "bg-accent font-medium text-accent-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
    >
      <SectionLabelView section={section} />
    </button>
  );
}
