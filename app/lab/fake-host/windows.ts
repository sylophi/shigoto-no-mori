// Windows of the app in a state worth looking at: a posed path on the fake
// host and the steps that bring the page there. The scene viewer lists them
// and scene compare shoots them, so they cover the containers too.
import {
  LOCAL_DEVICE_ID,
  MACBOOK_ID,
  MINI_ID,
} from "@shigomori/ui/fixtures/fixtures.ts";

// Written as weblab steps, so a session runs them as they are.
export type WindowStep =
  | { click: { role: string; name: string } | { text: string } }
  | { press: string }
  | { type: string }
  | { js: string }
  | { expect: string };

export interface WindowPose {
  path: string;
  size?: readonly [width: number, height: number];
  steps?: readonly WindowStep[];
}

// The desktop window's default size in main/index.ts, and a phone's.
export const DESKTOP = [920, 720] as const;
const PHONE = [390, 844] as const;

const page = (route: string, pose = "") =>
  `/?to=${encodeURIComponent(route)}${pose}`;
const SM = `/devices/${LOCAL_DEVICE_ID}/projects/p_sm`;
const HUMMINGBIRD = `${SM}/worktrees/a10000000002`;
const migration = (pose: string) => page("/migration", `&migration=${pose}`);
const button = (name: string) => ({ click: { role: "button", name } });
const palette = (query: string): WindowStep[] => [
  { press: "ControlOrMeta+k" },
  { type: query },
];

export const windows = {
  firstRun: { path: "/?fresh=1" },
  migrationWaiting: { path: migration("waiting") },
  migrationImportStuck: { path: migration("importStuck") },
  migrationMoving: { path: migration("moving") },
  migrationStuck: { path: migration("stuck") },
  migrationStillStuck: {
    path: migration("stuck"),
    steps: [button("Retry"), { expect: "Still stuck after the retry." }],
  },
  forestPage: { path: page("/forest/projects") },
  phoneNotFound: { path: "/nowhere?shell=web", size: PHONE },
  settingsGeneral: {
    path: page("/settings", "&updates=sm"),
    steps: [button("General"), { expect: "Data location" }],
  },
  // A folder picker that says what the pick is for.
  dataFolderPicker: {
    path: page("/settings"),
    steps: [
      button("General"),
      button("Move data folder…"),
      { expect: "Choose its new parent folder" },
    ],
  },
  settingsAppearance: {
    path: page("/settings"),
    steps: [button("Appearance"), { expect: "Light palette" }],
  },
  // Its project's copy on MacBook, read before MacBook went away.
  configure: {
    path: page(`${SM}/configure`),
    steps: [
      { click: { role: "tab", name: "MacBook" } },
      { expect: "Carry over" },
      { js: `window.fakeHost.setPeer("${MACBOOK_ID}", "offline")` },
      { expect: "MacBook is offline" },
    ],
  },
  configureUnsaved: {
    path: page(`${SM}/configure`),
    steps: [
      { click: { role: "switch", name: "Show in the inbox" } },
      { expect: "Unsaved changes" },
    ],
  },
  tidy: {
    path: page("/tidy"),
    steps: [
      { expect: "merry-marmot" },
      { click: { role: "radio", name: "Project" } },
    ],
  },
  home: { path: "/?view=inbox" },
  newWorktreeBranch: {
    path: page(`${SM}/new`),
    steps: [
      { click: { role: "radio", name: "Branch from source" } },
      { press: "ControlOrMeta+a" },
      { type: "sheldon" },
      { click: { role: "checkbox", name: "Use branch name" } },
    ],
  },
  addProject: {
    path: "/?view=inbox",
    steps: [button("Add project"), { type: "dev/" }, { expect: "sandbox" }],
  },
  // The scene called changesPage is the marketing site's picture of it.
  changes: {
    path: page(`${HUMMINGBIRD}/diff`),
    steps: [
      { expect: "Include in commit" },
      { click: { role: "textbox", name: "Commit summary" } },
      { type: "Say what the commit button takes" },
    ],
  },
  commitPage: {
    path: page(`${HUMMINGBIRD}/commits/e7c0a52`),
    steps: [{ expect: "4 changed files" }, { expect: "The list keeps" }],
  },
  filesPage: {
    path: page(`${HUMMINGBIRD}/files?path=src/index.ts`),
    steps: [{ expect: "greeting" }],
  },
  // The scene called livePage is the marketing site's picture of it.
  live: {
    path: page("/live", "&mirrored=1"),
    size: [1300, 900],
    steps: [{ expect: "watching for changes" }],
  },
  // A fresh install runs nothing, and MacBook is out of reach.
  liveQuiet: {
    path: page("/live", "&fresh=1&peers=mb:offline"),
    steps: [{ expect: "All quiet in the forest" }],
  },
  // A query that finds a project, a page, worktrees and a branch to create.
  palette: { path: "/", steps: [...palette("or"), { expect: "Pages" }] },
  palettePicked: {
    path: "/",
    steps: [...palette("stale"), { press: "Tab" }, { expect: "Open changes" }],
  },
  // The end of its actions, where its scripts are, one of them running.
  palettePickedScripts: {
    path: "/",
    steps: [
      ...palette("stale"),
      { press: "Tab" },
      { press: "ArrowUp" },
      { expect: "Running" },
    ],
  },
  paletteEmpty: {
    path: "/",
    steps: palette("https://github.com/acme/rocket.git"),
  },
  // A project only MacBook holds.
  peerProjectPage: {
    path: page(`/devices/${MACBOOK_ID}/projects/mb_df/branches`, "&view=inbox"),
    steps: [{ expect: "Manage branches" }],
  },
  // Mini takes no commands from this device.
  peerReadOnly: {
    path: page(
      `/devices/${MINI_ID}/projects/mini_sm/branches`,
      "&view=inbox&peers=mb:connected,mini:connected",
    ),
    steps: [{ expect: "Read-only until Mini" }],
  },
  // Deleted behind a page that was open on it.
  missingWorktree: {
    path: page(`${HUMMINGBIRD}/files`),
    steps: [
      { expect: "README.md" },
      {
        js: `window.fakeHost.worktree("${LOCAL_DEVICE_ID}", "remove", "happy-hummingbird")`,
      },
      { expect: "This worktree was deleted." },
    ],
  },
  folderPicker: {
    path: page(`${SM}/configure/worktree-location`),
    steps: [
      { click: { text: "Custom path" } },
      button("Choose folder…"),
      { type: "dev/" },
      { expect: "sandbox" },
    ],
  },
  // One folder in, so the way back shows.
  pathPicker: {
    path: page(`${SM}/configure`),
    steps: [
      button("Add file or folder"),
      { expect: "node_modules" },
      { press: "Enter" },
      { expect: "Go up" },
    ],
  },
} satisfies Record<string, WindowPose>;
