import { useEffect, useRef } from "react";
import { useAuth } from "@clerk/react";
import {
  useAccountSignOut,
  useAccountStatus,
  useEnroll,
} from "@/hooks/account/useAccount";
import { credentialRevoked } from "@shigomori/contracts/modules/hub";
import { useClerkSignOut } from "@/hooks/account/useClerkAccount";
import { useHubBlock, useHubStatusKnown } from "@/hooks/remote/useHubStatus";
import { toast } from "@/lib/toast";
import { useFinishRedirectSignIn } from "@/hooks/account/useEnrollment";

export function ClerkAccountSync() {
  useFinishRedirectSignIn();
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const { data: status } = useAccountStatus();
  const enroll = useEnroll();
  const signOut = useAccountSignOut();
  const enrollMutate = enroll.mutate;
  const signOutMutate = signOut.mutate;
  const signOutPending = signOut.isPending;
  const configured = status?.configured === true;
  const enrolled = status?.signedIn;
  const accountId = status?.accountId;
  const armedFor = useRef<string | null>(null);
  const sawSession = useRef(false);

  const hubKnown = useHubStatusKnown();
  const block = useHubBlock();
  const revoked = block !== null && credentialRevoked(block);
  const sharedSignIn = status?.sharedSignIn === true;
  const clerkSignOut = useClerkSignOut();
  const clerkSignOutMutate = clerkSignOut.mutate;
  // On shared dev logins, drop only the account credential so clones keep their
  // Clerk session.
  const signOutNow = sharedSignIn ? signOutMutate : clerkSignOutMutate;
  // Ignore revocation triggered by our own sign-out closing the socket.
  const signingOut = signOutPending || clerkSignOut.isPending;
  const signedOutForBlock = useRef(false);
  useEffect(() => {
    if (!revoked) {
      signedOutForBlock.current = false;
      return;
    }
    if (
      !isLoaded ||
      enrolled === undefined ||
      signedOutForBlock.current ||
      signingOut
    ) {
      return;
    }
    signedOutForBlock.current = true;
    armedFor.current = userId ?? null;
    toast.warning("This device was removed from the account", {
      id: "account:revoked",
      description: "It has signed out. Sign in again to enroll it afresh.",
      duration: 15_000,
    });
    signOutNow();
  }, [revoked, isLoaded, enrolled, signingOut, signOutNow, userId]);

  useEffect(() => {
    if (!isLoaded || enrolled === undefined || !configured) return;
    if (isSignedIn && userId) {
      sawSession.current = true;
      if (enrolled && accountId === userId) {
        armedFor.current = userId;
      } else if (enrolled) {
        // Release mismatched account credential first because the hub refuses
        // cross-account re-enroll.
        if (!signOutPending) signOutMutate();
      } else if (armedFor.current !== userId && hubKnown && !revoked) {
        // Enroll once per Clerk user with a fresh token so failures or
        // sign-outs do not loop.
        armedFor.current = userId;
        enrollMutate(() => getToken({ skipCache: true }));
      }
    } else if (!isSignedIn) {
      armedFor.current = null;
      // Only sign out when a session observed in this process ends, not on cold
      // boot without Clerk.
      if (sawSession.current) {
        sawSession.current = false;
        if (enrolled && !signOutPending) signOutMutate();
      }
    }
  }, [
    isLoaded,
    hubKnown,
    revoked,
    isSignedIn,
    userId,
    enrolled,
    accountId,
    configured,
    signOutPending,
    enrollMutate,
    signOutMutate,
    getToken,
  ]);

  return null;
}
