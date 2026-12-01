import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
} from "react";
import { Button } from "../../primitives/button.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";

// First to lose its label, first.
export const LABEL_RANK = {
  mirrorTo: 1,
  files: 2,
  terminal: 3,
  options: 4,
  mirror: 5,
  agents: 6,
  delete: 7,
} as const;

// Every label ranked at or below this is collapsed. 0: none.
const CollapsedThrough = createContext(0);
export const CollapsedThroughProvider = CollapsedThrough.Provider;

// Collapsed, the label stays for screen readers and shows as the tooltip. No
// rank: the label never collapses (an armed delete asking for its second
// click).
export function FooterVerbView({
  rank,
  icon,
  label,
  tip,
  ...props
}: Omit<ComponentProps<typeof Button>, "children"> & {
  rank: number | undefined;
  icon: ReactNode;
  label: string;
  tip?: string;
}) {
  const through = useContext(CollapsedThrough);
  const collapsed = rank !== undefined && rank <= through;
  const shown = collapsed ? (tip ? `${label}: ${tip}` : label) : tip;
  return (
    <SimpleTooltip tip={shown}>
      <Button size="xs" {...props}>
        {icon}
        <span data-label-rank={rank} className="data-collapsed:sr-only">
          {label}
        </span>
      </Button>
    </SimpleTooltip>
  );
}
