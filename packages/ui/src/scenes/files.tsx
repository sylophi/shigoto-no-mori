import type { ReactNode } from "react";
import {
  FileTreeNoteView,
  FileTreeView,
} from "../views/files/FileTreeView.tsx";
import {
  FileViewerView,
  MarkdownFileView,
  MediaFileView,
} from "../views/files/FileViewerView.tsx";
import { defaultBinding } from "../lib/keymap.ts";
import { FilesNoteView } from "../views/files/WorktreeFilesView.tsx";
import { peerFilesHiddenNote } from "../lib/commandAccessCopy.ts";
import { fakeFile } from "../fixtures/filesFixtures.ts";
import { noop } from "./world.ts";

const find = {
  open: false,
  keys: defaultBinding("find").label,
  onToggle: noop,
};

const LEAF =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#3a9a5b" d="M5 19C5 9 11 4 20 4c0 9-5 15-15 15Z"/></svg>';

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xs text-muted-foreground">{label}</h2>
      <div className="flex h-40 flex-col overflow-hidden rounded-md border border-border">
        {children}
      </div>
    </section>
  );
}

export function FilesPartsScene() {
  const file = fakeFile("README.md");
  const readme = file.kind === "text" ? file.contents : "";
  return (
    <div className="grid h-full grid-cols-2 gap-6 overflow-hidden bg-background p-6 text-foreground">
      <Part label="Nothing picked">
        <FilesNoteView peerNote={null} />
      </Part>
      <Part label="A peer's files">
        <FilesNoteView peerNote={peerFilesHiddenNote("MacBook")} />
      </Part>
      <Part label="Reading">
        <FileViewerView
          path="src/index.ts"
          size={null}
          shown={null}
          onReveal={null}
          reading
          message={null}
          find={null}
          findBar={null}
        >
          {null}
        </FileViewerView>
      </Part>
      <Part label="Markdown, rendered">
        <FileViewerView
          path="README.md"
          size={readme.length}
          shown={{ value: "preview", onChange: noop }}
          onReveal={null}
          reading={false}
          message={null}
          find={find}
          findBar={null}
        >
          <MarkdownFileView source={readme} />
        </FileViewerView>
      </Part>
      <Part label="An image">
        <FileViewerView
          path="assets/leaf.svg"
          size={LEAF.length}
          shown={{ value: "preview", onChange: noop }}
          onReveal={null}
          reading={false}
          message={null}
          find={null}
          findBar={null}
        >
          <MediaFileView
            mime="image/svg+xml"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(LEAF)}`}
          />
        </FileViewerView>
      </Part>
      <Part label="Binary">
        <FileViewerView
          path="assets/logo.psd"
          size={48_213}
          shown={null}
          onReveal={null}
          reading={false}
          message="Binary file, not shown."
          find={null}
          findBar={null}
        >
          {null}
        </FileViewerView>
      </Part>
      <Part label="A folder that couldn't be read">
        <FileTreeView expanded={new Set()} onToggleFolder={noop}>
          {() => (
            <FileTreeNoteView depth={0}>Couldn't read folder</FileTreeNoteView>
          )}
        </FileTreeView>
      </Part>
    </div>
  );
}
