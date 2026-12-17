export type ReviewDeliveryDeps = {
  writeClipboard(text: string): Promise<void>;
  showInformationMessage(message: string): void;
  showWarningMessage(message: string): void;
  showErrorMessage(message: string): void;
  onCopied?: (payload: string, message: string, warning: boolean) => void;
  save?: (payload: string, warning?: string) => Promise<void>;
};

export async function deliverGitReview(
  deps: ReviewDeliveryDeps,
  payload: string,
  success: string,
  warning: string | undefined,
  copyFailure: string
): Promise<void> {
  if (deps.save) {
    await deps.save(payload, warning);
    return;
  }
  try {
    await deps.writeClipboard(payload);
  } catch {
    deps.showErrorMessage(copyFailure);
    return;
  }
  if (deps.onCopied) {
    deps.onCopied(payload, warning ?? success, warning !== undefined);
  } else if (warning) {
    deps.showWarningMessage(warning);
  } else {
    deps.showInformationMessage(success);
  }
}
