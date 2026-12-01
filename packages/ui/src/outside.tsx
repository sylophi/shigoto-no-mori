import { createContext, useContext } from "react";

export type Outside = {
  readonly openUrl: (url: string, errorTitle?: string) => void;
  readonly revealInFolder: (path: string, errorTitle: string) => void;
};

const OutsideContext = createContext<Outside>({
  openUrl: () => {},
  revealInFolder: () => {},
});

export const OutsideProvider = OutsideContext.Provider;

export function useOutside(): Outside {
  return useContext(OutsideContext);
}
