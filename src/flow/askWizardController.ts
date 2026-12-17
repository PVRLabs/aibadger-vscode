import type { ChatProviderMenuItem } from "./providers";
import { hasSelectorLikeContent } from "./selectors";
import { handoffInstructionAfterOpen } from "./messages";

export type AskWizardResult = {
  /** True if at least one successful Prompt 2 copy happened this session. */
  completedCopy: boolean;
};

export type PreparePromptAction = {
  /** When set, open this provider’s public chat page after copying Prompt 1. */
  openProviderId?: string;
  saveToDownloads?: boolean;
};

export type PreparePromptResult =
  | {
      ok: true;
      summaryLines?: readonly string[];
      summaryTitle?: string;
      summaryNote?: string;
      payloadSize?: string;
      badgerVersion?: string;
    }
  | { ok: false; message: string };

export type CopyRequestedFilesResult =
  | string
  | undefined
  | { error?: string; badgerVersion?: string; payloadSize?: string };

export type AskWizardControllerOptions = {
  chatProviders: readonly ChatProviderMenuItem[];
  /** Select the normal Ask flow or repository-level Deep Review behavior. */
  workflow?: "ask" | "deepReview";
  canSaveToDownloads?: boolean;
  onOpenExecutableRecovery?: () => Promise<boolean>;
  onPreparePrompt: (
    goal: string,
    action?: PreparePromptAction
  ) => Promise<PreparePromptResult>;
  validateSelectors: (text: string) => string | undefined;
  onCopyRequestedFiles: (
    goal: string,
    selectors: string,
    saveToDownloads?: boolean
  ) => Promise<CopyRequestedFilesResult>;
  onOpenHandoffGuide?: () => Promise<void>;
};

export type AskWizardControllerDeps = {
  postMessage(message: AskWizardContract.ToWebviewMessage): void;
  finish(value: AskWizardResult | undefined): void;
};

export type AskWizardController = {
  handleMessage(message: AskWizardContract.ToHostMessage): Promise<void>;
  resultOnDispose(): AskWizardResult | undefined;
};

/**
 * Pure host-side state machine for one Ask wizard session.
 *
 * VS Code panel creation, disposal, and message transport remain in the adapter.
 */
export function createAskWizardController(
  options: AskWizardControllerOptions,
  deps: AskWizardControllerDeps
): AskWizardController {
  let goal = "";
  let busy = false;
  let executableRecoveryBusy = false;
  let completedCopy = false;

  const result = (): AskWizardResult | undefined =>
    completedCopy ? { completedCopy: true } : undefined;

  return {
    async handleMessage(msg): Promise<void> {
      if (!msg || typeof msg !== "object" || !("type" in msg)) {
        return;
      }
      if (msg.type === "cancel" || msg.type === "close") {
        deps.finish(result());
        return;
      }
      if (msg.type === "openHandoffGuide") {
        try {
          await options.onOpenHandoffGuide?.();
        } catch {
          // Documentation is optional; an open failure must not affect the flow.
        }
        return;
      }
      if (msg.type === "openExecutableRecovery") {
        if (executableRecoveryBusy) {
          return;
        }
        executableRecoveryBusy = true;
        deps.postMessage({
          type: "executableStatus",
          unavailable: true,
          busy: true,
        });
        try {
          const recovered =
            (await options.onOpenExecutableRecovery?.()) ?? false;
          deps.postMessage({
            type: "executableStatus",
            unavailable: !recovered,
            busy: false,
          });
        } catch {
          deps.postMessage({
            type: "executableStatus",
            unavailable: true,
            busy: false,
          });
        } finally {
          executableRecoveryBusy = false;
        }
        return;
      }
      if (msg.type === "startAgain") {
        deps.postMessage({
          type: "showStep1",
          goal,
        });
        return;
      }
      if (msg.type === "step1Submit") {
        if (busy) {
          return;
        }
        const saveToDownloads = msg.saveToDownloads === true;
        if (saveToDownloads && !options.canSaveToDownloads) {
          deps.postMessage({ type: "step1Error", message: "Saving to Downloads requires a local VS Code desktop session." });
          return;
        }
        // Blank goal is allowed (the Ask flow maps it to its default).
        const text = typeof msg.text === "string" ? msg.text : "";
        goal = text.trim();
        const openProviderId =
          typeof msg.openProviderId === "string" && msg.openProviderId.length > 0
            ? msg.openProviderId
            : undefined;
        busy = true;
        deps.postMessage({ type: "busy", busy: true, step: 1 });
        try {
          const prepareResult = await options.onPreparePrompt(
            goal,
            saveToDownloads ? { saveToDownloads } : (openProviderId ? { openProviderId } : undefined)
          );
          if (!prepareResult.ok) {
            deps.postMessage({
              type: "step1Error",
              message: prepareResult.message,
            });
            return;
          }
          if (options.workflow === "deepReview") {
            completedCopy = true;
            deps.postMessage({
              type: "showStep2",
              ...(saveToDownloads ? { savedToDownloads: true } : {}),
              ...(prepareResult.payloadSize ? { payloadSize: prepareResult.payloadSize } : {}),
              ...(prepareResult.badgerVersion
                ? { badgerVersion: prepareResult.badgerVersion }
                : {}),
            });
            return;
          }
          const openedProviderName = openProviderId
            ? options.chatProviders.find((provider) => provider.id === openProviderId)
                ?.name
            : undefined;
          const summaryLines =
            prepareResult.summaryLines && prepareResult.summaryLines.length > 0
              ? [...prepareResult.summaryLines]
              : undefined;
          deps.postMessage({
            type: "showStep2",
            ...(prepareResult.payloadSize ? { payloadSize: prepareResult.payloadSize } : {}),
            ...(openedProviderName
              ? {
                  handoffInstruction:
                    handoffInstructionAfterOpen(openedProviderName),
                }
              : {}),
            ...(summaryLines ? { summaryLines } : {}),
            ...(prepareResult.summaryTitle ? { summaryTitle: prepareResult.summaryTitle } : {}),
            ...(prepareResult.summaryNote ? { summaryNote: prepareResult.summaryNote } : {}),
            ...(prepareResult.badgerVersion
              ? { badgerVersion: prepareResult.badgerVersion }
              : {}),
          });
        } catch {
          deps.postMessage({
            type: "step1Error",
            message: "Failed to prepare prompt. Please try again.",
          });
        } finally {
          busy = false;
          deps.postMessage({ type: "busy", busy: false, step: 1 });
        }
        return;
      }
      if (msg.type === "step2Submit") {
        if (busy) {
          return;
        }
        const saveToDownloads = msg.saveToDownloads === true;
        if (saveToDownloads && !options.canSaveToDownloads) {
          deps.postMessage({ type: "validationError", message: "Saving to Downloads requires a local VS Code desktop session." });
          return;
        }
        const text = typeof msg.text === "string" ? msg.text : "";
        if (text.trim() === "") {
          if (options.workflow === "deepReview") {
            deps.postMessage({
              type: "validationError",
              message: "Paste the AI response, or close when the review is complete.",
            });
          }
          return;
        }
        if (!hasSelectorLikeContent(text)) {
          if (saveToDownloads) {
            deps.postMessage({ type: "validationError", message: "Paste selector-only lines to save additional review context." });
          } else if (options.workflow === "deepReview") {
            deps.finish(result());
          }
          return;
        }
        const syntaxError = options.validateSelectors(text);
        if (syntaxError) {
          deps.postMessage({
            type: "validationError",
            message: syntaxError,
          });
          return;
        }
        busy = true;
        deps.postMessage({ type: "busy", busy: true, step: 2 });
        try {
          const copyResult = saveToDownloads
            ? await options.onCopyRequestedFiles(goal, text, true)
            : await options.onCopyRequestedFiles(goal, text);
          const error =
            typeof copyResult === "string"
              ? copyResult
              : copyResult?.error;
          if (error) {
            deps.postMessage({
              type: "validationError",
              message: error,
            });
            return;
          }
          if (copyResult && typeof copyResult !== "string" && copyResult.badgerVersion) {
            deps.postMessage({
              type: "badgerVersion",
              version: copyResult.badgerVersion,
            });
          }
          completedCopy = true;
          deps.postMessage({
            type: "showDone",
            ...(saveToDownloads ? { savedToDownloads: true } : {}),
            ...(copyResult && typeof copyResult !== "string" && copyResult.payloadSize
              ? { payloadSize: copyResult.payloadSize } : {}),
          });
        } catch {
          deps.postMessage({
            type: "validationError",
            message: "Failed to copy requested files. Please try again.",
          });
        } finally {
          busy = false;
          deps.postMessage({ type: "busy", busy: false, step: 2 });
        }
      }
    },

    resultOnDispose: result,
  };
}
