// A remote gated call names its line here in its Grant annotation
// (contract.ts).
export const GRANTS = {
  runCommands: {
    title: "Run commands as you",
    detail: "Edit and run scripts, and open and type into terminals.",
  },
  changeCode: {
    title: "Change your code",
    detail:
      "Create, delete and move worktrees, delete projects from disk, mirror worktrees into this machine (writing their files as they change), commit, discard changes, push (force push too), publish new repositories, and open, merge and close pull requests with this machine's Git and GitHub credentials.",
  },
  browseFiles: {
    title: "Browse your files",
    detail:
      "List folders anywhere on this machine, read any file in its worktrees, and add, clone or create projects in it.",
  },
  reachServers: {
    title: "Reach local servers",
    detail: "Forward ports to anything listening on this machine's localhost.",
  },
  changeApp: {
    title: "Change the app",
    detail:
      "Edit settings, install the CLI, shell hooks and agent hooks, run health check repairs, install updates and move the data folder.",
  },
} as const;

export type GrantId = keyof typeof GRANTS;
