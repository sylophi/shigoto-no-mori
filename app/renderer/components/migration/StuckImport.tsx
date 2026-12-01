// The app mounts only once its host is up, so a window whose 2.x import is
// stuck shows the migration page alone. A Retry past stuck boots it again.
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { migrationContract } from "@shigomori/contracts/modules/migration";
import type { MigrationProgress } from "@shigomori/contracts/schemas/migration";
import { ThemeRootProvider } from "@shigomori/ui/root.tsx";
import { AppShellView } from "@shigomori/ui/views/AppShellView.tsx";
import { MigrationView } from "@shigomori/ui/views/steps/MigrationView.tsx";
import type { ClientApi } from "@/lib/runtime/Api";

const stuck = (
  progress: MigrationProgress | null,
): progress is MigrationProgress => progress?.import?.state === "stuck";

export function stuckImport(api: ClientApi): Promise<MigrationProgress> {
  return new Promise((resolve) => {
    const settle = (progress: MigrationProgress | null) => {
      if (!stuck(progress)) return;
      stop();
      resolve(progress);
    };
    const stop = api.listen(api.pushes(migrationContract, "changed"), settle);
    void api.run(api.migration.read()).then(settle);
  });
}

function StuckImport({
  api,
  first,
}: {
  api: ClientApi;
  first: MigrationProgress;
}) {
  const [migration, setMigration] = useState(first);
  const [retrying, setRetrying] = useState(false);
  useEffect(
    () =>
      api.listen(api.pushes(migrationContract, "changed"), (progress) => {
        if (progress !== null && !stuck(progress)) location.reload();
        else if (progress !== null) setMigration(progress);
      }),
    [api],
  );
  return (
    <AppShellView phone={false} hasLocalHost sidebar={null}>
      <MigrationView
        migration={migration}
        onContinue={() => {}}
        onRetry={() => {
          setRetrying(true);
          void api.run(api.migration.retry()).finally(() => setRetrying(false));
        }}
        retrying={retrying}
        retried={false}
      />
    </AppShellView>
  );
}

export function mountStuckImport(
  api: ClientApi,
  element: HTMLElement,
  first: MigrationProgress,
): void {
  createRoot(element).render(
    <StrictMode>
      <ThemeRootProvider value={element}>
        <StuckImport api={api} first={first} />
      </ThemeRootProvider>
    </StrictMode>,
  );
}
