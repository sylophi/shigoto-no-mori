import { MigrationView } from "../views/steps/MigrationView.tsx";
import {
  MIGRATION_POSES,
  type MigrationPose,
} from "../fixtures/stepsFixtures.ts";
import { SceneWindowFrame } from "./frame.tsx";
import { noop } from "./world.ts";

function migration(pose: MigrationPose, retried = false) {
  return function MigrationScene() {
    return (
      <SceneWindowFrame sidebar={null}>
        <MigrationView
          migration={MIGRATION_POSES[pose].migration}
          onContinue={noop}
          onRetry={noop}
          retrying={false}
          retried={retried}
        />
      </SceneWindowFrame>
    );
  };
}

export const MigrationWaitingScene = migration("waiting");
export const MigrationImportStuckScene = migration("importStuck");
export const MigrationMovingScene = migration("moving");
export const MigrationStuckScene = migration("stuck");
export const MigrationStillStuckScene = migration("stuck", true);
export const MigrationDoneScene = migration("done");
