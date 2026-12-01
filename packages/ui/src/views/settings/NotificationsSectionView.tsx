import type { Dispatch, SetStateAction } from "react";
import { SectionIntro } from "../../primitives/section-heading.tsx";
import { ToggleRowView } from "../shared/ToggleRowView.tsx";
import type { ClientFormState } from "../../lib/settingsForm.ts";
import { fieldSetter } from "../../hooks/useDirtyForm.ts";

export function NotificationsSectionView({
  form,
  setForm,
}: {
  form: ClientFormState;
  setForm: Dispatch<SetStateAction<ClientFormState>>;
}) {
  const setField = fieldSetter(setForm);
  return (
    <section className="space-y-3">
      <SectionIntro title="System notifications">
        Sent while this window is in the background, about the coding agents in
        the worktrees it shows.
      </SectionIntro>
      <ToggleRowView
        checked={form.notifyAgentWaiting}
        onCheckedChange={setField("notifyAgentWaiting")}
        label="When an agent needs you"
        description="A permission prompt or a question, with what it asks."
      />
      <ToggleRowView
        checked={form.notifyAgentDone}
        onCheckedChange={setField("notifyAgentDone")}
        label="When an agent finishes its turn"
        description="With the message it ended on."
      />
    </section>
  );
}
