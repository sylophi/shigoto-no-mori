import { cn } from "../lib/utils.ts";

interface CenteredMessageProps {
  children: React.ReactNode;
  className?: string;
}

export function CenteredMessage({ children, className }: CenteredMessageProps) {
  return (
    <div
      className={cn(
        "flex h-full items-center justify-center text-sm text-muted-foreground",
        className,
      )}
    >
      {children}
    </div>
  );
}
