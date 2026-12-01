// An agent showing the user the app may point at these but never click, type
// into or press a key on them. Destructive controls, the access switches,
// terminals, and what runs code carry it.
export const USERS_ALONE = "data-users-alone";

export type UsersAloneReason = "destructive" | "access" | "terminal" | "run";

export const usersAlone = (reason: UsersAloneReason) => ({
  [USERS_ALONE]: reason,
});

export const destructiveMark = (variant: string | null | undefined) =>
  variant?.endsWith("destructive") === true ? usersAlone("destructive") : {};
