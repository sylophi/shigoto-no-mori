import type { Dispatch, SetStateAction } from "react";
import { fieldSetter } from "@shigomori/ui/hooks/useDirtyForm.ts";
import type { ClientFormState } from "@shigomori/ui/lib/settingsForm.ts";
import { useVillagerDataStatus } from "@/hooks/villagers/useVillagerData";
import { villageLifeShows } from "@shigomori/ui/lib/villageLife.ts";
import { VillageLifeSettingView } from "@shigomori/ui/views/settings/VillageLifeSettingView.tsx";
import { VillagerDataControl } from "./VillagerDataControl";
import { villageLifeRow } from "@shigomori/ui/views/settings/villagerDataView.ts";

export function VillageLifeSetting({
  form,
  setForm,
}: {
  form: ClientFormState;
  setForm: Dispatch<SetStateAction<ClientFormState>>;
}) {
  const { data: villagerData } = useVillagerDataStatus();
  const setField = fieldSetter(setForm);
  return (
    <VillageLifeSettingView
      view={villageLifeRow(villagerData)}
      shows={villageLifeShows(form, villagerData)}
      onVillageLifeChange={setField("villageLife")}
      villageNews={form.villageNews}
      onVillageNewsChange={setField("villageNews")}
      dataControl={<VillagerDataControl />}
    />
  );
}
