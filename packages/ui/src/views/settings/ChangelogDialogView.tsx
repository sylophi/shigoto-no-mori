import type { ReactNode } from "react";
import { ExternalLink, ScrollText, Sparkles } from "lucide-react";
import { errorMessageOf } from "@shigomori/contracts/errors";
import type { Release } from "@shigomori/contracts/schemas";
import {
  changelogFor,
  isBetween,
  releaseVersionOf,
} from "@shigomori/contracts/releaseVersions";
import { Button } from "../../primitives/button.tsx";
import { IconButton } from "../../primitives/icon-button.tsx";
import { LoadFailure } from "../../primitives/load-failure.tsx";
import { Markdown } from "../../primitives/markdown.tsx";
import { RowTag } from "../../primitives/row-tag.tsx";
import { Skeleton } from "../../primitives/skeleton.tsx";
import { TONE_PILL } from "../../primitives/status-dot.tsx";
import { useOutside } from "../../outside.tsx";
import { pluralize } from "@shigomori/contracts/words";
import {
  DialogBody,
  DialogFooter,
  DialogHeader,
} from "../../primitives/dialog.tsx";

export type StagedUpdate = { version: string; notes?: string };

export function ChangelogDialogView({
  installed,
  staged,
  updatedFrom,
  restartButton,
  releases,
  releasesPageUrl,
  onClose,
}: {
  // "v2.15.0" or "2.15.0", or "" or "dev" with nothing to measure against.
  installed: string;
  staged: StagedUpdate | null;
  updatedFrom?: string;
  restartButton?: ReactNode;
  releasesPageUrl: string;
  releases: {
    data: readonly Release[] | undefined;
    isError: boolean;
    error: unknown;
    onRetry: () => void;
  };
  onClose: () => void;
}) {
  const { openUrl } = useOutside();
  const version = releaseVersionOf(installed);
  const news =
    updatedFrom !== undefined
      ? { from: releaseVersionOf(updatedFrom), to: version }
      : staged !== null
        ? { from: version, to: staged.version }
        : null;
  const entries =
    releases.data === undefined
      ? undefined
      : changelogFor(releases.data, version, staged?.version ?? null);
  const shown =
    news === null
      ? entries
      : entries?.filter((entry) =>
          isBetween(entry.version, news.from, news.to),
        );
  // GitHub out of reach, or its list lacks the release: fall back to the
  // notes the update feed sent.
  const fallback: Release[] | undefined =
    news !== null && staged?.notes && (releases.isError || shown?.length === 0)
      ? [
          {
            version: staged.version,
            notes: staged.notes,
            publishedAt: null,
            prerelease: false,
            url: `${releasesPageUrl}/tag/v${staged.version}`,
          },
        ]
      : undefined;
  const list = fallback ?? shown;

  return (
    <>
      <DialogHeader
        tint={TONE_PILL[news === null ? "slate" : "sky"]}
        icon={news === null ? ScrollText : Sparkles}
        title={news === null ? "Changelog" : "What's new"}
        actions={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="All releases on GitHub"
            onClick={() => openUrl(releasesPageUrl)}
          >
            <ExternalLink />
          </Button>
        }
        onClose={onClose}
      >
        <p>{subtitle(version, news, list?.length)}</p>
      </DialogHeader>
      <DialogBody>
        {list !== undefined ? (
          list.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No release notes to show.
            </p>
          ) : (
            <ol className="space-y-8">
              {list.map((entry) => (
                <ReleaseEntry
                  key={entry.version}
                  entry={entry}
                  installed={entry.version === version}
                />
              ))}
            </ol>
          )
        ) : releases.isError ? (
          <LoadFailure
            message={`Couldn't load the changelog. ${errorMessageOf(releases.error)}`}
            onRetry={releases.onRetry}
          />
        ) : (
          <LoadingEntries />
        )}
      </DialogBody>
      {restartButton && <DialogFooter>{restartButton}</DialogFooter>}
    </>
  );
}

function subtitle(
  version: string,
  news: { from: string; to: string } | null,
  count: number | undefined,
): string {
  if (news !== null && news.from !== "" && count !== undefined && count > 1) {
    return `${pluralize(count, "release")}, up to v${news.to}`;
  }
  return version === ""
    ? "From the app's releases on GitHub"
    : `Installed: v${version}`;
}

function ReleaseEntry({
  entry,
  installed,
}: {
  entry: Release;
  installed: boolean;
}) {
  const { openUrl } = useOutside();
  return (
    <li className="space-y-2">
      <header className="flex items-center gap-2">
        <h3 className="font-mono text-sm font-semibold">v{entry.version}</h3>
        {installed && <RowTag>Installed</RowTag>}
        {entry.prerelease && <RowTag>Prerelease</RowTag>}
        <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
          {entry.publishedAt !== null && (
            <time dateTime={entry.publishedAt}>
              {new Date(entry.publishedAt).toLocaleDateString(undefined, {
                dateStyle: "medium",
              })}
            </time>
          )}
          <IconButton
            aria-label={`v${entry.version} on GitHub`}
            onClick={() => openUrl(entry.url)}
          >
            <ExternalLink className="size-3.5" />
          </IconButton>
        </span>
      </header>
      <Markdown
        source={withoutCompareLink(entry.notes)}
        className="text-foreground/90"
      />
    </li>
  );
}

// GitHub's notes end on a "**Full Changelog**" line, which the entry's own
// GitHub button already leads to.
function withoutCompareLink(notes: string): string {
  return notes.replace(/\n*\*\*Full Changelog\*\*:\s*\S+\s*$/, "");
}

function LoadingEntries() {
  return (
    <div className="space-y-6">
      {[0, 1].map((index) => (
        <div key={index} className="space-y-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-3.5 w-full" />
          <Skeleton className="h-3.5 w-5/6" />
          <Skeleton className="h-3.5 w-2/3" />
        </div>
      ))}
    </div>
  );
}
