import { formatPayloadSize } from "../shared/formatPayloadSize";
import type {
  BadgerReviewClient,
  GeneratePromptResult,
} from "../client/types";
import {
  promptCopiedMessage,
  promptCopiedOpenFailedMessage,
  promptCopiedOpenedMessage,
} from "../flow/messages";
import { providerById } from "../flow/providers";
import type { PreparePromptAction, PreparePromptResult } from "../flow/askWizardController";

export class DeepReviewPayloadCache {
  private prepared?: { input: string; result: Extract<GeneratePromptResult, { ok: true }> };

  async prepare(input: string, generate: () => Promise<GeneratePromptResult>): Promise<GeneratePromptResult> {
    if (this.prepared?.input === input) return this.prepared.result;
    this.prepared = undefined;
    const result = await generate();
    if (result.ok) this.prepared = { input, result };
    return result;
  }

  clear(): void {
    this.prepared = undefined;
  }
}

type DeepReviewDeliveryDeps = {
  writeClipboard: (text: string) => Promise<void>;
  showInformationMessage: (message: string) => void;
  onCopied?: (payload: string, message: string) => void;
  save?: (payload: string) => Promise<string>;
  cache?: DeepReviewPayloadCache;
};

export type DeepReviewPreparationDeps = {
  client: BadgerReviewClient;
  repositoryRoot: string;
  openExternal: (url: string) => Promise<boolean>;
} & DeepReviewDeliveryDeps;

export type DeepReviewContinuationDeps = Pick<
  DeepReviewPreparationDeps,
  "client" | "repositoryRoot"
> & DeepReviewDeliveryDeps;

/**
 * Generate the initial repository-scoped review request after explicit user
 * consent. Badger owns repository inspection and prompt formatting; the
 * extension delivers its successful stdout and optionally opens a provider.
 */
export async function prepareDeepReviewPrompt(
  guidance: string,
  action: PreparePromptAction | undefined,
  deps: DeepReviewPreparationDeps
): Promise<PreparePromptResult> {
  const generate = () => deps.client.reviewContext({
    repositoryRoot: deps.repositoryRoot,
    guidance: guidance.trim(),
    includeTopology: true,
  });
  const result = await (deps.cache ? deps.cache.prepare(guidance.trim(), generate) : generate());
  if (!result.ok) {
    return {
      ok: false,
      message: noReviewableChanges(result.message)
        ? "No reviewable changes found. Make or stage a change, then try Deep Review again."
        : result.message,
    };
  }

  const providerId = action?.openProviderId;
  const provider = providerId ? providerById(providerId) : undefined;
  if (providerId && !provider) {
    return { ok: false, message: "Unknown AI chat." };
  }

  const payloadBytes = Buffer.byteLength(result.prompt, "utf8");
  const delivery = await deliverPrompt(result.prompt, action?.saveToDownloads, deps,
    "Could not write the review prompt to the clipboard.");
  if (!delivery.ok) return delivery;

  if (!action?.saveToDownloads) {
    const message = provider
      ? (await deps.openExternal(provider.url))
        ? promptCopiedOpenedMessage(provider.name, payloadBytes)
        : promptCopiedOpenFailedMessage(provider.name, payloadBytes)
      : promptCopiedMessage(payloadBytes);
    notifyCopied(deps, result.prompt, message);
  }
  return {
    ok: true,
    payloadSize: formatPayloadSize(payloadBytes),
    ...(result.badgerVersion ? { badgerVersion: result.badgerVersion } : {}),
  };
}

function noReviewableChanges(message: string): boolean {
  return /no reviewable changes/i.test(message);
}

/**
 * Request stateless supplemental review context. The initial prompt is not an
 * input: Badger reads only the validated selectors and current repository.
 */
export async function continueDeepReview(
  selectors: string,
  deps: DeepReviewContinuationDeps,
  saveToDownloads?: boolean
): Promise<string | { badgerVersion?: string; payloadSize: string }> {
  const generate = () => deps.client.reviewContinuation({
    repositoryRoot: deps.repositoryRoot,
    selectors,
  });
  const result = await (deps.cache ? deps.cache.prepare(selectors, generate) : generate());
  if (!result.ok) {
    return result.message;
  }
  if (result.prompt.trim() === "") {
    deps.cache?.clear();
    return "Badger returned no usable supplemental review context.";
  }
  const delivery = await deliverPrompt(result.prompt, saveToDownloads, deps,
    "Could not write the supplemental review context to the clipboard.");
  if (!delivery.ok) return delivery.message;
  const payloadSize = formatPayloadSize(Buffer.byteLength(result.prompt, "utf8"));
  if (!saveToDownloads) {
    notifyCopied(deps, result.prompt,
      `Additional review context copied (${payloadSize}). Paste it into the same AI chat.`
    );
  }
  return {
    payloadSize,
    ...(result.badgerVersion ? { badgerVersion: result.badgerVersion } : {}),
  };
}

async function deliverPrompt(
  payload: string,
  save: boolean | undefined,
  deps: DeepReviewDeliveryDeps,
  copyError: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    if (save) {
      if (!deps.save) return { ok: false, message: "Saving to Downloads requires a local VS Code desktop session." };
      const destination = await deps.save(payload);
      deps.showInformationMessage(`Saved review request to ${destination}.`);
    } else {
      await deps.writeClipboard(payload);
    }
  } catch (error) {
    return { ok: false, message: save && error instanceof Error ? error.message : copyError };
  }
  deps.cache?.clear();
  return { ok: true };
}

function notifyCopied(deps: DeepReviewDeliveryDeps, payload: string, message: string): void {
  if (deps.onCopied) {
    deps.onCopied(payload, message);
  } else {
    deps.showInformationMessage(message);
  }
}
