import { PhoneBackBarView } from "../views/AppShellView.tsx";
import { ErrorFallbackView } from "../views/ErrorFallbackView.tsx";
import { defaultBinding } from "../lib/keymap.ts";
import { FirstRunView } from "../views/FirstRunView.tsx";
import { ForestPageView } from "../views/ForestPageView.tsx";
import { NotFoundPageView } from "../views/NotFoundPageView.tsx";
import { WhatsNewLinkView } from "../views/WhatsNewLinkView.tsx";
import { SceneWindowFrame } from "./frame.tsx";
import { SceneSidebar } from "./sidebar.tsx";
import { noop } from "./world.ts";

export function FirstRunScene() {
  return (
    <SceneWindowFrame>
      <FirstRunView
        worktreesDir="~/.sm/wt/"
        addKeys={defaultBinding("addProject").label}
        onAdd={noop}
      />
    </SceneWindowFrame>
  );
}

export function ForestPageScene() {
  return (
    <SceneWindowFrame sidebar={<SceneSidebar view="projects" />}>
      <ForestPageView phone={false} sidebar={null} />
    </SceneWindowFrame>
  );
}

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

export function PhoneNotFoundScene() {
  return (
    <SceneWindowFrame
      window="phone"
      pathname="/nowhere"
      backBar={<PhoneBackBarView label="Inbox" onBack={noop} />}
    >
      <NotFoundPageView onHome={noop} />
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
