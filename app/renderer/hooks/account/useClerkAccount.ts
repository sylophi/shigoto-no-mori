// These need a mounted ClerkProvider (useClerk throws outside one). Call them
// only from components ClerkGate keeps off the tree when Clerk is absent.
import { useAuth, useClerk, useUser } from "@clerk/react";
import { useMutation } from "@tanstack/react-query";
import { useApi } from "@/lib/runtime/pageApi";

export const CLERK_SIGN_OUT_KEY = ["clerkSignOut"] as const;

// Clerk first, so a hub hiccup can't leave a live session for
// ClerkAccountSync to re-enroll. The account half is Clerk's sign-out
// callback: without one clerk-js navigates away mid-revoke. With no Clerk
// session clerk-js skips the callback, so it runs here.
export function useClerkSignOut() {
  const api = useApi();
  const clerk = useClerk();
  return useMutation<void, Error, void>({
    mutationKey: CLERK_SIGN_OUT_KEY,
    mutationFn: async () => {
      let accountSignedOut = false;
      const signOutAccount = async (): Promise<void> => {
        accountSignedOut = true;
        await api.run(api.account.signOut());
      };
      await clerk.signOut(signOutAccount);
      if (!accountSignedOut) await signOutAccount();
    },
    meta: { errorTitle: "Couldn't sign out" },
  });
}

// Under an enrolled device, the sign-in expired.
export function useClerkSessionMissing(): boolean {
  const { isLoaded, isSignedIn } = useAuth();
  return isLoaded && !isSignedIn;
}

// Null rather than the Clerk user id, which no person recognises.
export function useAccountIdentity(): string | null {
  const { user } = useUser();
  return (
    user?.primaryEmailAddress?.emailAddress ||
    user?.fullName ||
    user?.username ||
    null
  );
}
