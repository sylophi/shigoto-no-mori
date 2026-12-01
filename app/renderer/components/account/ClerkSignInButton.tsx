import { useEnrollment } from "@/hooks/account/useEnrollment";
import { SignInButtonView } from "@shigomori/ui/views/account/AccountButtonsView.tsx";

// Mount only under the Clerk provider. When Clerk is signed in but the device
// is not enrolled, reopening the modal would do nothing, so the button retries
// the enrollment instead.
export function ClerkSignInButton() {
  const enrollment = useEnrollment({ again: true });
  return (
    <SignInButtonView
      retry={enrollment.step !== "sign-in"}
      pending={enrollment.step === "enrolling"}
      onClick={enrollment.run}
    />
  );
}
