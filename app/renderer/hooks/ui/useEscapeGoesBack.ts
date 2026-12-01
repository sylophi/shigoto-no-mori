import { useKeymapAction } from "./useKeymap";

// A page's own back button comes last in the document, so it wins over the
// window's. A page holding unsaved changes (data-hold-escape) keeps Escape:
// a slip of the key would drop the draft.
export function useEscapeGoesBack(): void {
  useKeymapAction("back", () => {
    if (all("[data-hold-escape]").some(visible)) return false;
    const back = all("[data-back-button]").findLast(visible);
    if (!back) return false;
    back.click();
  });
}

const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const visible = (el: HTMLElement) => el.checkVisibility();
