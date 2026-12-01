// In-memory stand-in for @clerk/react and @clerk/electron/react. The stub
// session's userId matches the fixture account id, so ClerkAccountSync
// never fires an enroll or sign-out.
import type { ReactNode } from "react";
import { FAKE_ACCOUNT_ID } from "@shigomori/ui/fixtures/fixtures.ts";

// Loose on purpose: only type-only imports reference it.
export type ClerkProviderProps = {
  publishableKey?: string;
  appearance?: unknown;
  children?: ReactNode;
};

export function ClerkProvider({ children }: ClerkProviderProps) {
  return children;
}

export function useAuth() {
  return {
    isLoaded: true,
    isSignedIn: true,
    userId: FAKE_ACCOUNT_ID,
    getToken: async () => "fake-session-token",
  };
}

export function useUser() {
  return {
    user: {
      primaryEmailAddress: { emailAddress: "rin@example.com" },
      fullName: "Rin Hoshizora",
      username: null,
    },
  };
}

export function useClerk() {
  return {
    openSignIn: () => {
      console.info("[fake-host] clerk.openSignIn()");
    },
    signOut: async (callback?: () => Promise<void> | void) => {
      await callback?.();
    },
  };
}
