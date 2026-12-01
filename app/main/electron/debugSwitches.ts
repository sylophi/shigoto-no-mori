// Reject remote-debugging switches in packaged builds so a debugger cannot
// bypass the signed app's keychain ACL.
const REMOTE_DEBUGGING = ["remote-debugging-port", "remote-debugging-pipe"];

export function asksForRemoteDebugging(
  hasSwitch: (name: string) => boolean,
): boolean {
  return REMOTE_DEBUGGING.some(hasSwitch);
}
