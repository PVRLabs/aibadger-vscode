import * as vscode from "vscode";
import { canSaveReviewToDownloads, saveLocalReviewPrompt } from "./downloads";
import type { ReviewDeliveryDeps } from "./reviewDelivery";

const SAVE_TO_DOWNLOADS = "Save to Downloads";
const RETRY_SAVE = "Retry Save";

export function supportsReviewDownloads(): boolean {
  return canSaveReviewToDownloads(process.platform, vscode.env.remoteName, vscode.env.uiKind === vscode.UIKind.Desktop);
}

export async function saveReviewToDownloads(payload: string): Promise<string> {
  return saveLocalReviewPrompt(payload, vscode.env.remoteName, vscode.env.uiKind === vscode.UIKind.Desktop);
}

async function saveWithNotification(payload: string, warning?: string): Promise<void> {
  for (;;) {
    let destination: string;
    try {
      destination = await saveReviewToDownloads(payload);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Check write access to Downloads and try again.";
      const action = await vscode.window.showErrorMessage(`Could not save review request. ${message}`, RETRY_SAVE);
      if (action === RETRY_SAVE) continue;
      return;
    }
    const message = `Saved review request to ${destination}.`;
    if (warning) {
      void vscode.window.showWarningMessage(`${message} ${warning}`);
    } else {
      void vscode.window.showInformationMessage(message);
    }
    return;
  }
}

export function notifyReviewCopied(payload: string, message: string, warning = false): void {
  // A warning already shows the context-budget details and should retain them.
  const notify = warning ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
  if (!supportsReviewDownloads()) {
    void notify(message);
    return;
  }
  void notify(message, SAVE_TO_DOWNLOADS).then((action) => {
    if (action === SAVE_TO_DOWNLOADS) return saveWithNotification(payload);
    return undefined;
  });
}

export function gitReviewDelivery(save: boolean): ReviewDeliveryDeps {
  return {
    writeClipboard: async (text) => { await vscode.env.clipboard.writeText(text); },
    showWarningMessage: (message) => { void vscode.window.showWarningMessage(message); },
    showInformationMessage: (message) => { void vscode.window.showInformationMessage(message); },
    showErrorMessage: (message) => { void vscode.window.showErrorMessage(message); },
    onCopied: notifyReviewCopied,
    ...(save ? { save: saveWithNotification } : {}),
  };
}
