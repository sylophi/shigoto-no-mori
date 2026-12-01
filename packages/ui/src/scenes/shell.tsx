import { ErrorFallbackView } from "../views/ErrorFallbackView.tsx";
import { ForestPageView } from "../views/ForestPageView.tsx";
import { WhatsNewLinkView } from "../views/WhatsNewLinkView.tsx";
import { SceneWindowFrame } from "./frame.tsx";
import { SceneSidebar } from "./sidebar.tsx";
import { noop } from "./world.ts";

export function PhoneInboxScene() {
  return (
    <SceneWindowFrame window="phone">
      <ForestPageView
        phone
        sidebar={<SceneSidebar shell="web" view="inbox" footer={false} />}
      />
    </SceneWindowFrame>
  );
}

export function CrashScene() {
  return (
    <div className="flex h-full flex-col bg-background">
      <ErrorFallbackView
        error={new Error("Cannot read properties of undefined (reading 'id')")}
        scope="view"
        action={{ label: "Reload", onClick: noop }}
      />
      <p className="p-4 text-xs text-muted-foreground">
        v3.1.0 is available. <WhatsNewLinkView onOpen={noop} />
      </p>
    </div>
  );
}
