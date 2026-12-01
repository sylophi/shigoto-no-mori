import { useAuth, useClerk } from "@clerk/react";
import { useIsMutating } from "@tanstack/react-query";
import { useEffect } from "react";
import {
  ENROLL_MUTATION_KEY,
  useAccountStatus,
  useEnroll,
} from "@/hooks/account/useAccount";
import { useHasLocalHost } from "@/lib/localHost";
import { type RendererApi, useApi } from "@/lib/runtime/pageApi";
import { toast } from "@/lib/toast";
import { errorMessageOf } from "@shigomori/contracts/errors";
import type { LoginCode } from "@shigomori/contracts/modules/login";
import { createExternalStore } from "@shigomori/ui/lib/externalStore.ts";
import { type Outside, useOutside } from "@shigomori/ui/outside.tsx";

export type EnrollmentStep = "done" | "enrolling" | "enroll" | "sign-in";

type Clerk = ReturnType<typeof useClerk>;
type OAuthStrategy = Parameters<
  NonNullable<Clerk["client"]>["signIn"]["authenticateWithRedirect"]
>[0]["strategy"];

const REDIRECT_RETURN_PARAM = "sm-sign-in";

// Clerk only exposes instance sign-in settings on this internal getter.
const ENVIRONMENT = "__internal_environment";
type UserSettings = {
  readonly authenticatableSocialStrategies?: OAuthStrategy[];
  readonly enabledFirstFactorIdentifiers?: unknown[];
  readonly web3FirstFactors?: unknown[];
  readonly attributes?: { readonly passkey?: { readonly enabled?: boolean } };
  readonly enterpriseSSO?: { readonly enabled?: boolean };
};

function onlyProvider(clerk: Clerk): OAuthStrategy | null {
  const environment = Reflect.get(clerk, ENVIRONMENT) as
    | { readonly userSettings?: UserSettings }
    | undefined;
  const settings = environment?.userSettings;
  const social = settings?.authenticatableSocialStrategies ?? [];
  const [only] = social;
  return social.length === 1 &&
    only !== undefined &&
    (settings?.enabledFirstFactorIdentifiers ?? []).length === 0 &&
    (settings?.web3FirstFactors ?? []).length === 0 &&
    settings?.attributes?.passkey?.enabled !== true &&
    settings?.enterpriseSSO?.enabled !== true
    ? only
    : null;
}

// Electron's Clerk bridge throws on concurrent sign-ins after clobbering the
// first attempt, so reopen its URL instead.
let signingIn = false;

export const codeSignIn = createExternalStore<LoginCode | null>(null);

async function signInWithCode(clerk: Clerk, api: RendererApi): Promise<void> {
  if (codeSignIn.get() !== null) return;
  let code: LoginCode | undefined;
  try {
    code = await api.run(api.account.startCodeSignIn());
    codeSignIn.publish(code);
    const ticket = await api.run(api.account.finishCodeSignIn(code));
    if (codeSignIn.get() !== code) return;
    const attempt = await clerk.client?.signIn.create({
      strategy: "ticket",
      ticket,
    });
    await clerk.setActive({ session: attempt?.createdSessionId ?? null });
  } catch (error) {
    if (code === undefined || codeSignIn.get() === code) {
      toast.error("Couldn't sign in", { description: errorMessageOf(error) });
    }
  } finally {
    if (codeSignIn.get() === code) codeSignIn.publish(null);
  }
}

function startSignIn(
  clerk: Clerk,
  hasLocalHost: boolean,
  openUrl: Outside["openUrl"],
): void {
  const strategy = onlyProvider(clerk);
  const signIn = clerk.client?.signIn;
  if (signingIn) {
    const url = signIn?.firstFactorVerification.externalVerificationRedirectURL;
    if (url) openUrl(url.href, "Couldn't open the sign-in");
    return;
  }
  if (strategy === null || signIn === undefined) {
    clerk.openSignIn(
      hasLocalHost ? undefined : { forceRedirectUrl: location.href },
    );
    return;
  }
  const back = new URL(location.href);
  back.searchParams.set(REDIRECT_RETURN_PARAM, "1");
  if (hasLocalHost) signingIn = true;
  signIn
    .authenticateWithRedirect({
      strategy,
      redirectUrl: back.href,
      redirectUrlComplete: location.href,
    })
    .catch((error: unknown) => {
      toast.error("Couldn't start the sign-in", {
        description: errorMessageOf(error),
      });
    })
    .finally(() => {
      signingIn = false;
    });
}

export function useFinishRedirectSignIn(): void {
  const hasLocalHost = useHasLocalHost();
  const clerk = useClerk();
  const { isLoaded } = useAuth();
  useEffect(() => {
    if (hasLocalHost || !isLoaded) return;
    const here = new URL(location.href);
    if (!here.searchParams.has(REDIRECT_RETURN_PARAM)) return;
    here.searchParams.delete(REDIRECT_RETURN_PARAM);
    history.replaceState(history.state, "", here.href);
    clerk
      .handleRedirectCallback({
        signInFallbackRedirectUrl: here.href,
        signUpFallbackRedirectUrl: here.href,
      })
      .catch((error: unknown) => {
        toast.error("Couldn't finish the sign-in", {
          description: errorMessageOf(error),
        });
      });
  }, [clerk, isLoaded, hasLocalHost]);
}

function enrollmentStep(facts: {
  readonly enrolled: boolean;
  readonly enrolling: boolean;
  readonly sessionLives: boolean;
  readonly again: boolean;
}): EnrollmentStep {
  if (facts.enrolled && !facts.again) return "done";
  if (facts.enrolling) return "enrolling";
  return facts.sessionLives ? "enroll" : "sign-in";
}

export function useEnrollment({ again = false } = {}): {
  step: EnrollmentStep;
  error: Error | null;
  run: () => void;
} {
  const { data: status } = useAccountStatus();
  const { isSignedIn, getToken } = useAuth();
  const clerk = useClerk();
  const hasLocalHost = useHasLocalHost();
  const { openUrl } = useOutside();
  const api = useApi();
  const enroll = useEnroll();
  const enrolling = useIsMutating({ mutationKey: ENROLL_MUTATION_KEY }) > 0;
  const step = enrollmentStep({
    enrolled: status?.signedIn === true,
    enrolling,
    sessionLives: isSignedIn === true,
    again,
  });
  return {
    step,
    error: enroll.error,
    run: () => {
      if (step === "enroll") {
        enroll.mutate(() => getToken({ skipCache: true }));
      } else if (step === "sign-in" && status?.codeSignIn === true) {
        void signInWithCode(clerk, api);
      } else if (step === "sign-in") {
        startSignIn(clerk, hasLocalHost, openUrl);
      }
    },
  };
}
