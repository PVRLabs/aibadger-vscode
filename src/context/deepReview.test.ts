import { strict as assert } from "node:assert";
import { continueDeepReview, DeepReviewPayloadCache, prepareDeepReviewPrompt } from "./deepReview";
import type { BadgerReviewClient } from "../client/types";

function harness(overrides: Partial<BadgerReviewClient> = {}) {
  const calls: string[] = [];
  const clipboard: string[] = [];
  const opened: string[] = [];
  const messages: string[] = [];
  const client: BadgerReviewClient = {
    async reviewContext(request) {
      calls.push(`context:${request.repositoryRoot}:${request.guidance}:${request.includeTopology}`);
      return { ok: true, prompt: "[TASK]\nreview\n[REPOSITORY: repo]\n" };
    },
    async reviewContinuation() {
      calls.push("continuation");
      return { ok: true, prompt: "supplemental" };
    },
    ...overrides,
  };
  return {
    client,
    calls,
    clipboard,
    opened,
    messages,
    deps: {
      client,
      repositoryRoot: "/repo",
      writeClipboard: async (text: string) => {
        clipboard.push(text);
      },
      openExternal: async (url: string) => {
        opened.push(url);
        return true;
      },
      showInformationMessage: (message: string) => {
        messages.push(message);
      },
    },
  };
}

suite("prepareDeepReviewPrompt", () => {
  test("generates once and copies stdout verbatim", async () => {
    const h = harness();
    const result = await prepareDeepReviewPrompt("  focus on races  ", undefined, h.deps);

    assert.deepEqual(result, { ok: true, payloadSize: "33 B" });
    assert.deepEqual(h.calls, ["context:/repo:focus on races:true"]);
    assert.deepEqual(h.clipboard, ["[TASK]\nreview\n[REPOSITORY: repo]\n"]);
    assert.equal((h.clipboard[0].match(/\[REPOSITORY: repo\]/g) ?? []).length, 1);
    assert.deepEqual(h.opened, []);
    assert.equal(
      h.messages[0],
      "AI Badger review prompt copied to clipboard (33 B)."
    );
  });

  test("copies before opening a provider and never puts the prompt in its URL", async () => {
    const h = harness();
    const order: string[] = [];
    h.deps.writeClipboard = async (text) => {
      order.push(`copy:${text}`);
      h.clipboard.push(text);
    };
    h.deps.openExternal = async (url) => {
      order.push(`open:${url}`);
      h.opened.push(url);
      return true;
    };

    const result = await prepareDeepReviewPrompt(
      "review",
      { openProviderId: "chatgpt" },
      h.deps
    );

    assert.deepEqual(result, { ok: true, payloadSize: "33 B" });
    assert.equal(order[0], "copy:[TASK]\nreview\n[REPOSITORY: repo]\n");
    assert.equal(order[1], "open:https://chatgpt.com");
    assert.ok(!h.opened[0].includes("[TASK]"));
    assert.deepEqual(h.messages, ["Prompt copied (33 B). ChatGPT opened."]);
  });

  test("reports payload size when copying succeeds but opening fails", async () => {
    const h = harness();
    h.deps.openExternal = async (url) => {
      h.opened.push(url);
      return false;
    };

    const result = await prepareDeepReviewPrompt(
      "review",
      { openProviderId: "claude" },
      h.deps
    );

    assert.deepEqual(result, { ok: true, payloadSize: "33 B" });
    assert.deepEqual(h.clipboard, ["[TASK]\nreview\n[REPOSITORY: repo]\n"]);
    assert.deepEqual(h.messages, [
      "Prompt copied (33 B). Could not open Claude.",
    ]);
  });

  test("does not write the clipboard when generation fails", async () => {
    const failed = harness({
      reviewContext: async () => ({
        ok: false,
        kind: "generationFailed",
        message: "No changes to review.",
      }),
    });
    const failedResult = await prepareDeepReviewPrompt("review", undefined, failed.deps);
    assert.deepEqual(failedResult, { ok: false, message: "No changes to review." });
    assert.deepEqual(failed.clipboard, []);
    assert.deepEqual(failed.opened, []);
  });

  test("keeps a clean repository on step 1 with an actionable message", async () => {
    const clean = harness({
      reviewContext: async () => ({
        ok: false,
        kind: "generationFailed",
        message: "Badger failed (exit 1): Error: api review-context found no reviewable changes",
      }),
    });

    const result = await prepareDeepReviewPrompt("review", undefined, clean.deps);

    assert.deepEqual(result, {
      ok: false,
      message: "No reviewable changes found. Make or stage a change, then try Deep Review again.",
    });
    assert.deepEqual(clean.clipboard, []);
    assert.deepEqual(clean.opened, []);
  });

  test("preserves clipboard atomicity when writing fails", async () => {
    const h = harness();
    h.deps.writeClipboard = async () => {
      throw new Error("clipboard unavailable");
    };
    const result = await prepareDeepReviewPrompt("review", { openProviderId: "claude" }, h.deps);

    assert.deepEqual(result, {
      ok: false,
      message: "Could not write the review prompt to the clipboard.",
    });
    assert.deepEqual(h.opened, []);
  });
});

suite("continueDeepReview", () => {
  test("copies supplemental stdout verbatim without regenerating initial context", async () => {
    const requests: Array<{ root: string; selectors: string }> = [];
    const h = harness({
      reviewContext: async () => {
        assert.fail("initial context must not be regenerated");
      },
      reviewContinuation: async (request) => {
        requests.push({
          root: request.repositoryRoot,
          selectors: request.selectors,
        });
        return { ok: true, prompt: "  [SUPPLEMENTAL]\ncurrent files\n" };
      },
    });

    const error = await continueDeepReview(
      "FILE:README.md\nPREFIX:src/a.ts#run\nNEAR:src/b.ts#call",
      h.deps
    );

    assert.deepEqual(error, { payloadSize: "31 B" });
    assert.deepEqual(h.messages, ["Additional review context copied (31 B). Paste it into the same AI chat."]);
    assert.deepEqual(requests, [{
      root: "/repo",
      selectors: "FILE:README.md\nPREFIX:src/a.ts#run\nNEAR:src/b.ts#call",
    }]);
    assert.deepEqual(h.clipboard, ["  [SUPPLEMENTAL]\ncurrent files\n"]);
  });

  test("leaves clipboard unchanged on failure, cancellation, and empty output", async () => {
    for (const result of [
      { ok: false as const, kind: "generationFailed" as const, message: "partial files unavailable" },
      { ok: false as const, kind: "cancelled" as const, message: "Cancelled." },
      { ok: true as const, prompt: " \n" },
    ]) {
      const h = harness({ reviewContinuation: async () => result });
      const error = await continueDeepReview("FILE:a.go", h.deps);
      assert.ok(error);
      assert.deepEqual(h.clipboard, []);
    }
  });

  test("reports clipboard failure without claiming success", async () => {
    const h = harness();
    h.deps.writeClipboard = async () => {
      throw new Error("clipboard unavailable");
    };

    const error = await continueDeepReview("FILE:a.go", h.deps);

    assert.equal(
      error,
      "Could not write the supplemental review context to the clipboard."
    );
    assert.deepEqual(h.messages, []);
  });
});

suite("Deep Review clipboard byte size", () => {
  test("counts UTF-8 bytes including surrounding whitespace", async () => {
    const h = harness({ reviewContinuation: async () => ({ ok: true, prompt: " é🐾\n" }) });
    const result = await continueDeepReview("FILE:a.ts", h.deps);
    assert.deepEqual(result, { payloadSize: "8 B" });
    assert.deepEqual(h.messages, ["Additional review context copied (8 B). Paste it into the same AI chat."]);
  });
});

suite("Deep Review Downloads", () => {
  test("retries the initial save without regenerating or copying", async () => {
    const h = harness();
    const attempts: string[] = [];
    const deps = {
      ...h.deps,
      cache: new DeepReviewPayloadCache(),
      save: async (text: string) => {
        attempts.push(text);
        if (attempts.length === 1) throw new Error("Check Downloads permissions.");
        return "/Downloads/badger-prompt.txt";
      },
    };
    assert.deepEqual(await prepareDeepReviewPrompt("review", { saveToDownloads: true }, deps), {
      ok: false, message: "Check Downloads permissions.",
    });
    assert.deepEqual(h.messages, []);
    assert.equal((await prepareDeepReviewPrompt("review", { saveToDownloads: true }, deps)).ok, true);
    assert.deepEqual(h.calls, ["context:/repo:review:true"]);
    assert.deepEqual(attempts, Array(2).fill("[TASK]\nreview\n[REPOSITORY: repo]\n"));
    assert.deepEqual(h.clipboard, []);
    assert.match(h.messages[0], /Saved review request to .*badger-prompt.txt/);
  });

  test("reuses supplemental context when retry switches from Save to Copy", async () => {
    const h = harness();
    const copiedNotificationPayloads: string[] = [];
    const deps = {
      ...h.deps,
      cache: new DeepReviewPayloadCache(),
      save: async () => { throw new Error("Check Downloads permissions."); },
      onCopied: (payload: string) => { copiedNotificationPayloads.push(payload); },
    };
    assert.equal(await continueDeepReview("FILE: src/a.ts", deps, true), "Check Downloads permissions.");
    assert.deepEqual(h.clipboard, []);
    assert.deepEqual(await continueDeepReview("FILE: src/a.ts", deps), { payloadSize: "12 B" });
    assert.deepEqual(h.calls, ["continuation"]);
    assert.deepEqual(copiedNotificationPayloads, h.clipboard);
    assert.deepEqual(h.clipboard, ["supplemental"]);
  });
});
