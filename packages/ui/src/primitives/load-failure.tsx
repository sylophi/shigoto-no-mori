import { Button } from "./button.tsx";
import { EmptyPanel } from "./empty-panel.tsx";

export function LoadFailure({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <EmptyPanel>
      <p className="select-text">{message}</p>
      <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
        Retry
      </Button>
    </EmptyPanel>
  );
}
