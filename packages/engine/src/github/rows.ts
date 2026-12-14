import {
  isBranchsOwn,
  PullRequestSchema,
} from "@shigomori/contracts/schemas/pullRequest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as GoJson from "../goJson.ts";
import { CheckNode, checkVerdict } from "../mergeProgress.ts";

// The method as GraphQL spells it (MERGE, SQUASH, REBASE).
type AutoMergeRequest = { readonly mergeMethod: string };

// The optional fields are left out when empty, as Go's omitempty does.
export type PullRequestSummary = {
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly isDraft: boolean;
  readonly url: string;
  readonly baseRefName: string;
  readonly headRefName: string;
  readonly headRefOid?: string;
  readonly isCrossRepository?: true;
  readonly mergeStateStatus?: string;
  readonly autoMergeRequest?: AutoMergeRequest;
};

type PullRequestChecks = {
  readonly total: number;
  readonly passing: number;
  readonly failing: number;
  readonly pending: number;
};

export type PullRequestCard = PullRequestSummary & {
  readonly checks?: PullRequestChecks;
};

// A field gh wasn't asked for is at its zero.
const Row = Schema.Struct({
  number: GoJson.count,
  title: GoJson.text,
  state: GoJson.text,
  isDraft: GoJson.flag,
  url: GoJson.text,
  baseRefName: GoJson.text,
  headRefName: GoJson.text,
  headRefOid: GoJson.text,
  isCrossRepository: GoJson.flag,
  mergeStateStatus: GoJson.text,
  body: GoJson.text,
  autoMergeRequest: Schema.optional(
    Schema.NullOr(Schema.Struct({ mergeMethod: GoJson.text })),
  ),
  author: GoJson.struct(Schema.Struct({ login: GoJson.text })),
  updatedAt: GoJson.text,
  additions: GoJson.count,
  deletions: GoJson.count,
  changedFiles: GoJson.count,
  statusCheckRollup: GoJson.list(
    Schema.Struct({
      ...CheckNode.fields,
      detailsUrl: GoJson.text,
      targetUrl: GoJson.text,
    }),
  ),
});
export type PullRequestRow = typeof Row.Type;

export const rowOf = Schema.decodeUnknownOption(Schema.fromJsonString(Row));
export const rowsOf = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Row)),
);

// Strict: a missing field must fail the read, not decode as zero the way
// the lenient Row does.
export const detailRowsOf = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        ...Row.fields,
        number: PullRequestSchema.fields.number,
        url: PullRequestSchema.fields.url,
        title: Schema.String,
        state: PullRequestSchema.fields.state,
        isDraft: Schema.Boolean,
        baseRefName: Schema.String,
        updatedAt: Schema.String,
        additions: Schema.Natural,
        deletions: Schema.Natural,
        changedFiles: Schema.Natural,
      }),
    ),
  ),
);

export const SUMMARY_FIELDS =
  "number,title,state,isDraft,url,baseRefName,headRefName,isCrossRepository";

export const DETAIL_FIELDS = [
  SUMMARY_FIELDS,
  "body,mergeStateStatus,autoMergeRequest,author,updatedAt,additions,deletions,changedFiles,statusCheckRollup",
];

// A few, not one: --head matches the name across every fork, so a
// stranger's fork PR of the same name may be newer than the branch's own.
export const lookupArgs = (
  branch: string,
  state: "all" | "open" | "merged",
  fields: ReadonlyArray<string>,
) => [
  "pr",
  "list",
  "--state",
  state,
  "--head",
  branch,
  "--limit",
  "10",
  "--json",
  fields.join(","),
];

export const summaryOf = (row: PullRequestRow): PullRequestSummary => ({
  number: row.number,
  title: row.title,
  state: row.state,
  isDraft: row.isDraft,
  url: row.url,
  baseRefName: row.baseRefName,
  headRefName: row.headRefName,
  ...(row.headRefOid === "" ? {} : { headRefOid: row.headRefOid }),
  ...(row.isCrossRepository ? { isCrossRepository: true as const } : {}),
  ...(row.mergeStateStatus === ""
    ? {}
    : { mergeStateStatus: row.mergeStateStatus }),
  ...(row.autoMergeRequest
    ? { autoMergeRequest: { mergeMethod: row.autoMergeRequest.mergeMethod } }
    : {}),
});

// One node is one verdict (checkVerdict).
export const rollupChecks = (
  nodes: ReadonlyArray<CheckNode>,
): PullRequestChecks => {
  const checks = { total: 0, passing: 0, failing: 0, pending: 0 };
  for (const node of nodes) {
    checks.total++;
    checks[checkVerdict(node)]++;
  }
  return checks;
};

// The first that is from this repository, or is the fork's one the branch
// was checked out from (`checkedOut`, by branch).
export const ownByBranch = <
  A extends {
    readonly number: number;
    readonly headRefName: string;
    readonly isCrossRepository?: boolean;
  },
>(
  rows: ReadonlyArray<A>,
  checkedOut: ReadonlyMap<string, number>,
): ReadonlyMap<string, A> => {
  const own = new Map<string, A>();
  for (const row of rows) {
    if (
      !own.has(row.headRefName) &&
      isBranchsOwn(row, checkedOut.get(row.headRefName))
    ) {
      own.set(row.headRefName, row);
    }
  }
  return own;
};

export const ownOf = (
  rows: ReadonlyArray<PullRequestRow>,
  branch: string,
  checkedOut: ReadonlyMap<string, number>,
) => Option.fromNullishOr(ownByBranch(rows, checkedOut).get(branch));
