import { watchTable } from "./changes.ts";

// The host follows its mirrors' re-keys from it, whichever process made them.
export const wtMovesWatched = watchTable("wt_moves");
