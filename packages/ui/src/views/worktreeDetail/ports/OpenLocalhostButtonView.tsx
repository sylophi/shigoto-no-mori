import { ExternalLink } from "lucide-react";
import { Button } from "../../../primitives/button.tsx";
import { useOutside } from "../../../outside.tsx";

export function OpenLocalhostButtonView({ port }: { port: number }) {
  const { openUrl } = useOutside();
  const url = `http://localhost:${port}`;
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={`Open ${url}`}
      onClick={() => openUrl(url, "Couldn't open the port")}
    >
      <ExternalLink data-icon="inline-start" />
      Open
    </Button>
  );
}
