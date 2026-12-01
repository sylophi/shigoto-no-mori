// Imported ahead of the app, whose modules read the platform as they load.
export const posedOnWindows = (
  new URLSearchParams(location.search).get("windows") ?? ""
)
  .split(",")
  .includes("sm");
if (posedOnWindows) {
  Object.defineProperty(navigator, "platform", { value: "Win32" });
}
