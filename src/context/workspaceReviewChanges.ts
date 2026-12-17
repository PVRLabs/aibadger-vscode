import { deliverGitReview, type ReviewDeliveryDeps } from "../review/reviewDelivery";
import { buildRepositoryReviewPayload } from "./repositoryReviewChanges";
import { buildReviewPayload, reviewBudgetWarning } from "../review/reviewPayload";
import { MAX_REVIEW_PAYLOAD_BYTES, REVIEW_TASK } from "../review/reviewPayloadPolicy";
import { workspaceRepositories } from "../review/workspaceReviewContract";
import { formatPayloadSize } from "../shared/formatPayloadSize";

export const WORKSPACE_REVIEW_NO_CHANGE_MESSAGE = "No workspace changes to copy for review.";
export const WORKSPACE_REVIEW_FAILED_MESSAGE = "Could not prepare all workspace changes for review.";
export const WORKSPACE_REVIEW_OVERFLOW_MESSAGE = "The review request is too large to copy. Select fewer changed files in Source Control, then right-click and choose AI Badger: Copy Selected Changes for Review.";
export const WORKSPACE_REVIEW_COPY_FAILURE_MESSAGE = "Could not write the workspace review request to the clipboard.";

export type WorkspaceReviewDeps = {
  buildRepository?: typeof buildRepositoryReviewPayload;
} & ReviewDeliveryDeps;

export async function copyWorkspaceChangesForReview(
  changedRepositoryRoots: readonly string[],
  deps: WorkspaceReviewDeps
): Promise<void> {
  const overflowMessage = deps.save
    ? WORKSPACE_REVIEW_OVERFLOW_MESSAGE.replace("to copy", "to save").replace("Copy Selected Changes", "Save Selected Changes")
    : WORKSPACE_REVIEW_OVERFLOW_MESSAGE;
  const repositories = workspaceRepositories(changedRepositoryRoots);
  if (repositories.length === 0) {
    deps.showInformationMessage(deps.save ? "No workspace changes to save for review." : WORKSPACE_REVIEW_NO_CHANGE_MESSAGE);
    return;
  }

  const framing = `[TASK]\n${REVIEW_TASK}\n\n[WORKSPACE REVIEW CONTEXT]\n`;
  const framingBytes = Buffer.byteLength(framing, "utf8") + repositories.reduce(
    (total) => total + Buffer.byteLength("\n\n", "utf8"),
    0
  );
  const perRepositoryBytes = Math.floor((MAX_REVIEW_PAYLOAD_BYTES - framingBytes) / repositories.length);
  if (perRepositoryBytes <= 0) {
    deps.showErrorMessage(overflowMessage);
    return;
  }

  const buildRepository = deps.buildRepository ?? buildRepositoryReviewPayload;
  const results = await Promise.all(repositories.map((repository) =>
    buildRepository({
      kind: "repository",
      repositoryId: repository.id,
      repositoryRoot: repository.repositoryRoot,
    }, {
      buildPayload: (diff, files, label) => buildReviewPayload(diff, files, label, {
        maxPayloadBytes: perRepositoryBytes,
        includeTask: false,
      }),
    }).catch(() => ({ ok: false as const, reason: "git-failed" as const }))
  ));

  if (results.some((result) => !result.ok && result.reason === "mandatory-overflow")) {
    deps.showErrorMessage(overflowMessage);
    return;
  }
  if (results.some((result) => !result.ok)) {
    deps.showErrorMessage(WORKSPACE_REVIEW_FAILED_MESSAGE);
    return;
  }

  const successful = results.filter((result) => result.ok);
  const payload = framing + successful.map((result) =>
    `\n\n${result.payload}`
  ).join("");
  if (Buffer.byteLength(payload, "utf8") > MAX_REVIEW_PAYLOAD_BYTES) {
    deps.showErrorMessage(overflowMessage);
    return;
  }

  const changedFiles = successful.reduce((total, result) => total + result.changedFiles.length, 0);
  const payloadBytes = Buffer.byteLength(payload, "utf8");
  const warning = reviewBudgetWarning(
    successful.flatMap((result) => result.statuses),
    payloadBytes,
    successful.reduce((total, result) => total + result.includedFiles.length, 0),
    Boolean(deps.save)
  );
  await deliverGitReview(
    deps, payload,
    `Copied workspace review request for ${repositories.length} ${repositories.length === 1 ? "repository" : "repositories"} and ${changedFiles} changed ${changedFiles === 1 ? "file" : "files"} (${formatPayloadSize(payloadBytes)}). Paste it into your AI chat to get a review. Nothing is shared until you paste it.`,
    warning, WORKSPACE_REVIEW_COPY_FAILURE_MESSAGE
  );
}
