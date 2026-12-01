// The Open button that opens a port on this machine in the browser,
// shared by the local row (the port itself), and the forward band and
// the Live page's forward (the local end of a live forward). Same
// failure toast as primitives/external-link.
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
