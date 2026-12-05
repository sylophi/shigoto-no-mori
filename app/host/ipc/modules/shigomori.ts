import type { shigomoriContract } from "@shigomori/contracts/modules/shigomori";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import type * as DeviceId from "@host/lib/config/DeviceId";
import type * as Engine from "@host/lib/Engine";
import { findProject } from "@host/lib/projects";
import * as Views from "@host/lib/Views";
import * as EngineConfig from "@shigomori/engine/Config";
import * as Effect from "effect/Effect";
import { switchSync } from "@host/lib/sharedSettings/projectSettings";

const configView = (projectId: string) => `shigomori:watch:${projectId}`;

const read = Effect.fnUntraced(function* (projectId: string) {
  const project = yield* findProject(projectId);
  return yield* (yield* EngineConfig.Config).readProject(
    EngineConfig.projectScope(project),
  );
});

export const shigomoriViews: ViewHandlers<
  typeof shigomoriContract,
  Views.Services | Engine.Services
> = {
  watch: ({ projectId }) =>
    Views.view(
      configView(projectId),
      () => read(projectId),
      Views.wrote("projects", "project_config", "shared_settings"),
    ),
};

export const shigomoriHandlers = {
  read: ({ projectId }) => read(projectId),
  patch: ({ projectId, patch }) =>
    Effect.gen(function* () {
      const project = yield* findProject(projectId);
      yield* (yield* EngineConfig.Config).patchProject(
        EngineConfig.projectScope(project),
        patch,
      );
      yield* Views.reread(configView(projectId));
    }),
  syncSettings: ({ projectId, on }) => switchSync(projectId, on),
} satisfies EffectHandlers<
  typeof shigomoriContract,
  unknown,
  Views.Services | Engine.Services | DeviceId.DeviceId
>;
