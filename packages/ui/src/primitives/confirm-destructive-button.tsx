import type React from "react";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "./button.tsx";
import { SimpleTooltip } from "./tooltip.tsx";

type ButtonProps = React.ComponentProps<typeof Button>;

interface ConfirmDestructiveButtonProps {
  armed: boolean;
  pending: boolean;
  pendingLabel: string;
  idleLabel: string;
  armedLabel?: string;
  onClick: () => void;
  // For a reason other than the removal under way.
  disabled?: boolean;
  disabledReason?: string;
  icon?: React.ReactNode;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
}

const BIN = <Trash2 aria-hidden className="size-3.5" />;

export function ConfirmDestructiveButton({
  armed,
  pending,
  pendingLabel,
  idleLabel,
  armedLabel = "Click again to confirm",
  onClick,
  disabled = false,
  disabledReason,
  icon = BIN,
  variant = "outline-destructive",
  size = "sm",
  className,
}: ConfirmDestructiveButtonProps) {
  return (
    <SimpleTooltip tip={disabledReason}>
      <Button
        type="button"
        size={size}
        variant={variant}
        disabled={pending || disabled || disabledReason !== undefined}
        aria-pressed={armed}
        onClick={onClick}
        className={className}
      >
        {pending ? (
          <>
            <Loader2 aria-hidden className="animate-spin" />
            {pendingLabel}
          </>
        ) : (
          <>
            {icon}
            {armed ? armedLabel : idleLabel}
          </>
        )}
      </Button>
    </SimpleTooltip>
  );
}
