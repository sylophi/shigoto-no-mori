import type { ReactNode } from "react";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { warmOnRest } from "../lib/pointerIntent.ts";
import { SimpleTooltip } from "./tooltip.tsx";
import { cn } from "../lib/utils.ts";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  tip?: string;
  ariaLabel?: string;
  // Pair it with `tip` saying why.
  disabled?: boolean;
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  disabled,
  className,
  optionClassName,
  warm,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
}: {
  value: T;
  onChange: (next: T) => void;
  warm?: (option: T) => void;
  options: readonly SegmentedOption<T>[];
  disabled?: boolean;
  className?: string;
  // Sizing only: color and selection stay uniform across call sites.
  optionClassName?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
}) {
  return (
    <RadioGroup
      value={value}
      onValueChange={(next) => onChange(next as T)}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      data-slot="segmented-control"
      className={cn(
        "inline-flex shrink-0 rounded-md border border-input p-0.5",
        className,
      )}
    >
      {options.map((opt) => (
        <SimpleTooltip key={opt.value} tip={opt.tip}>
          <Radio.Root
            value={opt.value}
            nativeButton
            render={<button type="button" aria-label={opt.ariaLabel} />}
            disabled={disabled || opt.disabled}
            {...warmOnRest(warm && (() => warm(opt.value)))}
            className={cn(
              // Concentric with the track: its rounded-md radius minus the
              // p-0.5 padding, so it holds when a theme scales --radius.
              "inline-flex items-center gap-1 rounded-[calc(var(--radius)*0.8-2px)] transition-colors",
              optionClassName ?? "px-3 py-1 text-xs",
              value === opt.value
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:text-foreground",
              (disabled || opt.disabled) && "cursor-not-allowed opacity-50",
            )}
          >
            {opt.label}
          </Radio.Root>
        </SimpleTooltip>
      ))}
    </RadioGroup>
  );
}
