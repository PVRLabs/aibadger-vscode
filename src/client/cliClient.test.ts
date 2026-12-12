import * as assert from "assert";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import {
  BLANK_GOAL_WIRE_PLACEHOLDER,
  buildExtractArgs,
  buildPromptArgs,
  buildReviewContextArgs,
  buildReviewContinuationArgs,
  canStartBadgerExecutable,
  createBadgerCliClient,
  EXTRACT_API_ARGS,
  goalTextForWire,
  PROMPT_API_ARGS,
  PROMPT_FOCUS,
  parseBadgerVersionOutput,
  REVIEW_CONTEXT_API_ARGS,
  REVIEW_CONTINUATION_API_ARGS,
  type RunProcess,
  type RunProcessResult,
} from "./cliClient";
import {
  DEFAULT_EXECUTABLE,
  EXECUTABLE_ENV,
  EXECUTABLE_PATH_SETTING,
  resolveBadgerExecutable,
} from "./resolveExecutable";
import type { ExtractRequest, PromptRequest } from "./types";
import { validateSelectors } from "../flow/selectors";
import { continueDeepReview } from "../context/deepReview";

const STUB_EXECUTABLE = "badger";

const baseRequest: PromptRequest = {
  projectRoot: path.join(path.sep, "ws", "alpha"),
  scope: "internal/scanner",
  request: "Explain how greeting works.",
  focus: "design",
};

const PROMPT1_STDOUT =
  "[PROJECT TOPOLOGY]\nRoot: /ws/alpha\n\n[TASK]\nExplain how greeting works.\n\n[CONSTRAINT]\nFILE:\n";

const PROMPT2_STDOUT =
  "[PROJECT TOPOLOGY]\n\n[TASK]\nExplain how greeting works.\n\n[OUTPUT CONSTRAINT]\nUse context.\n\n[CONTEXT]\n// README.md\nhello\n";

/** Assert relative scope is never on the wire; --root is required. */
function assertRootNoScope(
  args: readonly string[],
  projectRoot: string,
  scope?: string
): void {
  assert.ok(args.includes("--root"), `argv must include --root\n${args.join(" ")}`);
  const rootIdx = args.indexOf("--root");
  assert.strictEqual(args[rootIdx + 1], projectRoot);
  assert.ok(!args.includes("--scope"));
  assert.ok(!args.includes("--project-root"));
  assert.ok(!args.includes("--projectRoot"));
  assert.ok(!args.includes("--cwd"));
  if (scope) {
    assert.ok(
      !args.includes(scope),
      `relative scope must not appear on argv: ${scope}\n${args.join(" ")}`
    );
  }
}

/** Stub CLI that validates real API argv and returns canned stdout. */
function createStubRunProcess(options?: {
  promptStdout?: string;
  extractStdout?: string;
  promptExit?: number;
  extractExit?: number;
  promptStderr?: string;
  extractStderr?: string;
}): {
  runProcess: RunProcess;
  calls: { executable: string; args: string[] }[];
} {
  const calls: { executable: string; args: string[] }[] = [];
  const runProcess: RunProcess = async (executable, args) => {
    if (args[0] === "--version") {
      return { exitCode: 0, stdout: "badger v0.2.8\n", stderr: "" };
    }
    calls.push({ executable, args: [...args] });
    const op = args[1]; // api <op>
    if (op === "prompt") {
      return {
        exitCode: options?.promptExit ?? 0,
        stdout: options?.promptStdout ?? PROMPT1_STDOUT,
        stderr: options?.promptStderr ?? "",
      };
    }
    if (op === "extract") {
      return {
        exitCode: options?.extractExit ?? 0,
        stdout: options?.extractStdout ?? PROMPT2_STDOUT,
        stderr: options?.extractStderr ?? "",
      };
    }
    return {
      exitCode: 2,
      stdout: "",
      stderr: `Error: unknown api operation: ${op}\n`,
    };
  };
  return { runProcess, calls };
}

suite("buildPromptArgs", () => {
  test("uses api prompt with --root, fixed design focus, and --input", () => {
    const args = buildPromptArgs("/proj", "/tmp/goal.txt", "design");
    assert.deepStrictEqual(args, [
      "api",
      "prompt",
      "--root",
      "/proj",
      "--focus",
      "design",
      "--input",
      "/tmp/goal.txt",
    ]);
    assert.deepStrictEqual([...PROMPT_API_ARGS], ["api", "prompt"]);
    assert.strictEqual(PROMPT_FOCUS, "design");
  });
});

suite("buildExtractArgs", () => {
  test("uses api extract with --root, focus, --input selectors, and --goal-file", () => {
    const args = buildExtractArgs("/proj", "/tmp/sel.txt", "/tmp/goal.txt", "design");
    assert.deepStrictEqual(args, [
      "api",
      "extract",
      "--root",
      "/proj",
      "--focus",
      "design",
      "--input",
      "/tmp/sel.txt",
      "--goal-file",
      "/tmp/goal.txt",
    ]);
    assert.deepStrictEqual([...EXTRACT_API_ARGS], ["api", "extract"]);
  });
});

suite("review API argv", () => {
  test("builds complete review-context argv with explicit optional inputs", () => {
    assert.deepStrictEqual(
      buildReviewContextArgs("/repo", "branch", {
        ref: "origin/main",
        guidanceFile: "/tmp/guidance.txt",
        pathsFile: "/tmp/paths.json",
        maxPayloadBytes: 262144,
        maxFileBytes: 32768,
      }),
      [
        "api", "review-context", "--root", "/repo", "--mode", "branch",
        "--ref", "origin/main", "--input", "/tmp/guidance.txt",
        "--paths-file", "/tmp/paths.json", "--max-payload-bytes", "262144",
        "--max-file-bytes", "32768",
      ]
    );
    assert.deepStrictEqual([...REVIEW_CONTEXT_API_ARGS], ["api", "review-context"]);
  });

  test("omits absent review-context optional flags", () => {
    assert.deepStrictEqual(buildReviewContextArgs("/repo", "default"), [
      "api", "review-context", "--root", "/repo", "--mode", "default",
    ]);
  });

  test("requests topology only with the explicit feature flag", () => {
    assert.deepStrictEqual(buildReviewContextArgs("/repo", "default", { includeTopology: true }), [
      "api", "review-context", "--root", "/repo", "--mode", "default", "--include-topology",
    ]);
  });

  test("builds review-continuation argv and limits", () => {
    assert.deepStrictEqual(
      buildReviewContinuationArgs("/repo", "/tmp/selectors.txt", {
        maxPayloadBytes: 8192,
        maxFileBytes: 4096,
      }),
      [
        "api", "review-continuation", "--root", "/repo", "--input",
        "/tmp/selectors.txt", "--max-payload-bytes", "8192",
        "--max-file-bytes", "4096",
      ]
    );
    assert.deepStrictEqual([...REVIEW_CONTINUATION_API_ARGS], [
      "api", "review-continuation",
    ]);
  });
});

suite("goalTextForWire", () => {
  test("uses placeholder only when blank", () => {
    assert.strictEqual(goalTextForWire(""), BLANK_GOAL_WIRE_PLACEHOLDER);
    assert.strictEqual(goalTextForWire("   "), BLANK_GOAL_WIRE_PLACEHOLDER);
    assert.strictEqual(goalTextForWire("real goal"), "real goal");
  });
});

suite("canStartBadgerExecutable", () => {
  test("returns false only when the process cannot be started", async () => {
    const available = await canStartBadgerExecutable(
      STUB_EXECUTABLE,
      async (executable, args) => {
        assert.strictEqual(executable, STUB_EXECUTABLE);
        assert.deepStrictEqual(args, ["--version"]);
        return {
          exitCode: 0,
          stdout: "badger v0.2.8\n",
          stderr: "",
        };
      }
    );
    const unavailable = await canStartBadgerExecutable(
      STUB_EXECUTABLE,
      async () => ({
        error: { code: "ENOENT", message: "not found" },
      })
    );

    assert.strictEqual(available, true);
    assert.strictEqual(unavailable, false);
  });

  test("treats any started process as present regardless of exit code", async () => {
    const available = await canStartBadgerExecutable(
      STUB_EXECUTABLE,
      async () => ({
        exitCode: 2,
        stdout: "",
        stderr: "unknown flag: --version",
      })
    );

    assert.strictEqual(available, true);
  });
});

suite("parseBadgerVersionOutput", () => {
  test("accepts release and development version lines", () => {
    assert.strictEqual(parseBadgerVersionOutput("badger v0.3.1\n"), "v0.3.1");
    assert.strictEqual(
      parseBadgerVersionOutput("badger v0.3.1-dev\n"),
      "v0.3.1-dev"
    );
  });

  test("rejects malformed, empty, and multi-line output", () => {
    for (const output of ["", "badger 0.3.1", "badger vnext extra", "badger v0.3.1\nlog"]) {
      assert.strictEqual(parseBadgerVersionOutput(output), undefined);
    }
  });
});

suite("resolveBadgerExecutable", () => {
  test("defaults to badger on PATH", () => {
    assert.strictEqual(
      resolveBadgerExecutable(() => undefined, {}),
      DEFAULT_EXECUTABLE
    );
    assert.strictEqual(DEFAULT_EXECUTABLE, "badger");
  });

  test("prefers env over setting", () => {
    const exe = resolveBadgerExecutable(
      (key) =>
        key === EXECUTABLE_PATH_SETTING ? "/from/setting/badger" : undefined,
      { [EXECUTABLE_ENV]: "/from/env/badger" }
    );
    assert.strictEqual(exe, "/from/env/badger");
  });

  test("uses setting when env is unset", () => {
    const exe = resolveBadgerExecutable(
      (key) =>
        key === EXECUTABLE_PATH_SETTING ? "/configured/badger" : undefined,
      {}
    );
    assert.strictEqual(exe, "/configured/badger");
  });

  test("trims whitespace and ignores empty overrides", () => {
    assert.strictEqual(
      resolveBadgerExecutable(() => "  ", { [EXECUTABLE_ENV]: "  " }),
      DEFAULT_EXECUTABLE
    );
  });
});

suite("createBadgerCliClient against stubbed badger API", () => {
  test("probes version after success and caches it for later operations", async () => {
    let versionCalls = 0;
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async (_exe, args) => {
        if (args[0] === "--version") {
          versionCalls += 1;
          return { exitCode: 0, stdout: "badger v0.3.1-dev\n", stderr: "" };
        }
        return { exitCode: 0, stdout: PROMPT1_STDOUT, stderr: "" };
      },
    });

    const first = await client.generatePrompt(baseRequest);
    const second = await client.generatePrompt(baseRequest);
    assert.strictEqual(first.ok && first.badgerVersion, "v0.3.1-dev");
    assert.strictEqual(second.ok && second.badgerVersion, "v0.3.1-dev");
    assert.strictEqual(versionCalls, 1);
  });

  test("retries a failed version probe without failing the prompt", async () => {
    let versionCalls = 0;
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async (_exe, args) => {
        if (args[0] === "--version") {
          versionCalls += 1;
          return versionCalls === 1
            ? { exitCode: 2, stdout: "", stderr: "unknown flag" }
            : { exitCode: 0, stdout: "badger v0.3.1\n", stderr: "" };
        }
        return { exitCode: 0, stdout: PROMPT1_STDOUT, stderr: "" };
      },
    });

    const first = await client.generatePrompt(baseRequest);
    const second = await client.generatePrompt(baseRequest);
    assert.strictEqual(first.ok, true);
    assert.strictEqual(second.ok && second.badgerVersion, "v0.3.1");
    assert.strictEqual(versionCalls, 2);
  });

  test("shares an in-flight version probe across concurrent operations", async () => {
    let releaseProbe: (() => void) | undefined;
    let versionStarted!: () => void;
    const probeStarted = new Promise<void>((resolve) => {
      versionStarted = resolve;
    });
    let versionCalls = 0;
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async (_exe, args) => {
        if (args[0] === "--version") {
          versionCalls += 1;
          versionStarted();
          await new Promise<void>((resolve) => {
            releaseProbe = resolve;
          });
          return { exitCode: 0, stdout: "badger v0.3.1-dev\n", stderr: "" };
        }
        return { exitCode: 0, stdout: PROMPT1_STDOUT, stderr: "" };
      },
    });

    const first = client.generatePrompt(baseRequest);
    const second = client.generatePrompt(baseRequest);
    await probeStarted;
    assert.strictEqual(versionCalls, 1);
    releaseProbe?.();
    const results = await Promise.all([first, second]);
    assert.ok(results.every((result) => result.ok));
    assert.ok(results.every((result) => result.ok && result.badgerVersion === "v0.3.1-dev"));
  });

  test("writes goal, captures exact Prompt 1 stdout, cleans temp, passes --root", async () => {
    const { runProcess, calls } = createStubRunProcess();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aibadger-cli-"));
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess,
      tmpDir,
    });

    const result = await client.generatePrompt(baseRequest);
    assert.strictEqual(result.ok, true);
    if (!result.ok) {
      return;
    }

    assert.strictEqual(result.prompt, PROMPT1_STDOUT);
    assert.strictEqual(result.badgerVersion, "v0.2.8");
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].executable, STUB_EXECUTABLE);
    const args = calls[0].args;
    assert.deepStrictEqual(args.slice(0, 2), ["api", "prompt"]);
    assertRootNoScope(args, baseRequest.projectRoot, baseRequest.scope);
    assert.deepStrictEqual(args.slice(args.indexOf("--focus"), args.indexOf("--focus") + 2), [
      "--focus",
      "design",
    ]);
    assert.strictEqual(args[args.indexOf("--input")], "--input");
    const goalPath = args[args.indexOf("--input") + 1];
    assert.ok(goalPath.startsWith(tmpDir));
    assert.ok(
      /aibadger-goal-\d+-[0-9a-f]+\.txt$/.test(path.basename(goalPath))
    );

    await assert.rejects(() => fs.access(goalPath), /ENOENT/);
    assert.deepStrictEqual(await fs.readdir(tmpDir), []);
    await fs.rmdir(tmpDir);
  });

  test("multiline goal is transported via the input file", async () => {
    const multiline = "Line one.\nLine two.\n\nLine four.";
    let writtenGoal = "";
    const runProcess: RunProcess = async (_exe, args) => {
      const goalPath = args[args.indexOf("--input") + 1];
      writtenGoal = await fs.readFile(goalPath, "utf8");
      return {
        exitCode: 0,
        stdout: PROMPT1_STDOUT,
        stderr: "",
      };
    };

    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess,
    });

    const result = await client.generatePrompt({
      projectRoot: baseRequest.projectRoot,
      request: multiline,
      focus: "design",
    });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(writtenGoal, multiline);
  });

  test("blank goal uses wire placeholder in the goal file", async () => {
    let writtenGoal = "";
    const runProcess: RunProcess = async (_exe, args) => {
      writtenGoal = await fs.readFile(args[args.indexOf("--input") + 1], "utf8");
      return { exitCode: 0, stdout: PROMPT1_STDOUT, stderr: "" };
    };
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess,
    });

    const result = await client.generatePrompt({
      projectRoot: baseRequest.projectRoot,
      request: "   \n\t  ",
      focus: "design",
    });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(writtenGoal, BLANK_GOAL_WIRE_PLACEHOLDER);
    // Still uses api prompt, not topology.
    // (runProcess sees full args via the written file path check above)
  });

  test("does not impose the review input limit on Prompt 1 goals", async () => {
    const oversizedForReview = "g".repeat(1024 * 1024 + 1);
    let writtenBytes = 0;
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async (_exe, args) => {
        writtenBytes = Buffer.byteLength(
          await fs.readFile(args[args.indexOf("--input") + 1], "utf8"),
          "utf8"
        );
        return { exitCode: 0, stdout: PROMPT1_STDOUT, stderr: "" };
      },
    });

    const result = await client.generatePrompt({
      ...baseRequest,
      request: oversizedForReview,
    });

    assert.strictEqual(result.ok, true);
    assert.strictEqual(writtenBytes, Buffer.byteLength(oversizedForReview, "utf8"));
  });

  test("missing input style failure maps to generationFailed", async () => {
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => ({
        exitCode: 1,
        stdout: "",
        stderr: "Error: reading api input file: open /tmp/gone.txt: no such file\n",
      }),
    });

    const result = await client.generatePrompt(baseRequest);
    assert.strictEqual(result.ok, false);
    if (result.ok) {
      return;
    }
    assert.strictEqual(result.kind, "generationFailed");
    assert.ok(result.message.includes("exit 1"));
    assert.ok(result.message.includes("reading api input file"));
    assert.ok(!result.message.includes(baseRequest.request));
  });

  test("development-only input flag failure maps to unsupportedApi", async () => {
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => ({
        exitCode: 1,
        stdout: "",
        stderr:
          "Error: the following flags are only available in development builds: --input\n",
      }),
    });

    const result = await client.generatePrompt(baseRequest);
    assert.strictEqual(result.ok, false);
    if (result.ok) {
      return;
    }
    assert.strictEqual(result.kind, "unsupportedApi");
    assert.ok(result.message.includes("does not support the required API"));
  });

  test("unavailable executable maps to executableUnavailable", async () => {
    const client = createBadgerCliClient({
      executable: path.join(
        path.sep,
        "nonexistent",
        "aibadger-missing-cli-xyz"
      ),
      // Real spawn so ENOENT is observed.
    });

    const result = await client.generatePrompt(baseRequest);
    assert.strictEqual(result.ok, false);
    if (result.ok) {
      return;
    }
    assert.strictEqual(result.kind, "executableUnavailable");
    assert.ok(result.message.toLowerCase().includes("not found"));
  });

  test("empty stdout on exit 0 is malformedResult", async () => {
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => ({
        exitCode: 0,
        stdout: "  \n\t  ",
        stderr: "",
      }),
    });

    const result = await client.generatePrompt(baseRequest);
    assert.strictEqual(result.ok, false);
    if (result.ok) {
      return;
    }
    assert.strictEqual(result.kind, "malformedResult");
    assert.ok(result.message.toLowerCase().includes("empty"));
  });

  test("unsupported API style stderr maps to unsupportedApi", async () => {
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => ({
        exitCode: 1,
        stdout: "",
        stderr: "Error: unknown api operation: promptx\n",
      }),
    });

    const result = await client.generatePrompt(baseRequest);
    assert.strictEqual(result.ok, false);
    if (result.ok) {
      return;
    }
    assert.strictEqual(result.kind, "unsupportedApi");
    assert.ok(result.message.toLowerCase().includes("does not support"));
  });

  test("temp goal file is deleted even when process fails", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aibadger-cli-fail-"));
    let goalPath = "";
    const runProcess: RunProcess = async (_exe, args) => {
      goalPath = args[args.indexOf("--input") + 1];
      await fs.access(goalPath);
      return {
        exitCode: 1,
        stdout: "",
        stderr: "Error: boom\n",
      } satisfies RunProcessResult;
    };

    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess,
      tmpDir,
    });

    const result = await client.generatePrompt(baseRequest);
    assert.strictEqual(result.ok, false);
    assert.ok(goalPath);
    await assert.rejects(() => fs.access(goalPath), /ENOENT/);
    assert.deepStrictEqual(await fs.readdir(tmpDir), []);
    await fs.rmdir(tmpDir);
  });

  test("a thrown process runner becomes a safe failure and still cleans temp", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aibadger-throw-"));
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      tmpDir,
      runProcess: async () => {
        throw new Error("runner exploded");
      },
    });

    const result = await client.generatePrompt(baseRequest);

    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.strictEqual(result.kind, "generationFailed");
      assert.ok(result.message.includes("Could not run Badger"));
      assert.ok(result.message.includes("runner exploded"));
    }
    assert.deepStrictEqual(await fs.readdir(tmpDir), []);
    await fs.rmdir(tmpDir);
  });

  test("cleanup failures do not mask a successful operation", async () => {
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => ({
        exitCode: 0,
        stdout: PROMPT1_STDOUT,
        stderr: "",
      }),
      tempFiles: {
        open: async () => ({
          writeFile: async () => undefined,
          close: async () => undefined,
        }),
        unlink: async () => {
          throw new Error("cleanup failed");
        },
      },
    });

    const result = await client.generatePrompt(baseRequest);
    assert.strictEqual(result.ok, true);
  });

  test("creates temporary inputs exclusively with owner-only permissions", async () => {
    const openOptions: Array<{ flags: "wx"; mode: 0o600 }> = [];
    const writeOptions: Array<{ encoding: "utf8" }> = [];
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => ({ exitCode: 0, stdout: PROMPT1_STDOUT, stderr: "" }),
      tempFiles: {
        open: async (_file, flags, mode) => {
          openOptions.push({ flags, mode });
          return {
            writeFile: async (_contents, options) => {
              writeOptions.push(options);
            },
            close: async () => undefined,
          };
        },
        unlink: async () => undefined,
      },
    });

    const result = await client.generatePrompt(baseRequest);

    assert.strictEqual(result.ok, true);
    assert.deepStrictEqual(openOptions, [{ flags: "wx", mode: 0o600 }]);
    assert.deepStrictEqual(writeOptions, [{ encoding: "utf8" }]);
  });

  test("leaves a colliding pre-existing temporary file untouched", async () => {
    let processCalls = 0;
    const unlinks: string[] = [];
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => {
        processCalls += 1;
        return { exitCode: 0, stdout: PROMPT1_STDOUT, stderr: "" };
      },
      tempFiles: {
        open: async () => {
          const error = new Error("file already exists") as NodeJS.ErrnoException;
          error.code = "EEXIST";
          throw error;
        },
        unlink: async (file) => {
          unlinks.push(file);
        },
      },
    });

    const result = await client.generatePrompt(baseRequest);

    assert.strictEqual(result.ok, false);
    assert.strictEqual(processCalls, 0);
    assert.deepStrictEqual(unlinks, []);
  });

  test("argv includes projectRoot as --root but never relative scope", async () => {
    let args: string[] = [];
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async (_e, a) => {
        if (a[0] === "--version") {
          return { exitCode: 0, stdout: "badger v0.2.8\n", stderr: "" };
        }
        args = [...a];
        return { exitCode: 0, stdout: PROMPT1_STDOUT, stderr: "" };
      },
    });

    await client.generatePrompt({
      projectRoot: "/secret/root",
      scope: "secret/scope",
      request: "goal text",
      focus: "design",
    });

    assertRootNoScope(args, "/secret/root", "secret/scope");
    assert.ok(!args.includes("secret/scope"));
  });
});

suite("createBadgerCliClient extractPrompt against stubbed badger API", () => {
  const extractRequest: ExtractRequest = {
    projectRoot: baseRequest.projectRoot,
    scope: "internal/greeting",
    request: "Explain how greeting works.",
    selectors: "FILE:README.md\nPREFIX:cmd/demo/main.go#func main",
    focus: "design",
  };

  test("transports selectors + goal, captures Prompt 2, cleans both temps", async () => {
    let writtenSelectors = "";
    let writtenGoal = "";
    const { runProcess, calls } = createStubRunProcess();
    const wrapping: RunProcess = async (exe, args) => {
      const inputIdx = args.indexOf("--input");
      const goalIdx = args.indexOf("--goal-file");
      writtenSelectors = await fs.readFile(args[inputIdx + 1], "utf8");
      writtenGoal = await fs.readFile(args[goalIdx + 1], "utf8");
      return runProcess(exe, args);
    };

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aibadger-ext-"));
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: wrapping,
      tmpDir,
    });

    const result = await client.extractPrompt(extractRequest);
    assert.strictEqual(result.ok, true);
    if (!result.ok) {
      return;
    }

    assert.strictEqual(writtenSelectors, extractRequest.selectors);
    assert.strictEqual(writtenGoal, extractRequest.request);
    assert.strictEqual(result.prompt, PROMPT2_STDOUT);

    assert.strictEqual(calls.length, 1);
    const args = calls[0].args;
    assert.deepStrictEqual(args.slice(0, 2), ["api", "extract"]);
    assertRootNoScope(args, extractRequest.projectRoot, extractRequest.scope);
    assert.deepStrictEqual(args.slice(args.indexOf("--focus"), args.indexOf("--focus") + 2), [
      "--focus",
      "design",
    ]);
    assert.strictEqual(args[args.indexOf("--input")], "--input");
    assert.strictEqual(args[args.indexOf("--goal-file")], "--goal-file");

    assert.deepStrictEqual(await fs.readdir(tmpDir), []);
    await fs.rmdir(tmpDir);
  });

  test("extract failure cleans temps and maps to generationFailed", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aibadger-extf-"));
    let selectorPath = "";
    let goalPath = "";
    const runProcess: RunProcess = async (_e, args) => {
      selectorPath = args[args.indexOf("--input") + 1];
      goalPath = args[args.indexOf("--goal-file") + 1];
      await fs.access(selectorPath);
      await fs.access(goalPath);
      return {
        exitCode: 1,
        stdout: "",
        stderr: "Error: no safe files could be extracted\n",
      } satisfies RunProcessResult;
    };

    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess,
      tmpDir,
    });

    const result = await client.extractPrompt({
      ...extractRequest,
      selectors: "FILE:not-found.go",
    });
    assert.strictEqual(result.ok, false);
    if (result.ok) {
      return;
    }
    assert.strictEqual(result.kind, "generationFailed");
    assert.ok(!result.message.includes(extractRequest.selectors));
    assert.ok(!result.message.includes(extractRequest.request));
    await assert.rejects(() => fs.access(selectorPath), /ENOENT/);
    await assert.rejects(() => fs.access(goalPath), /ENOENT/);
    assert.deepStrictEqual(await fs.readdir(tmpDir), []);
    await fs.rmdir(tmpDir);
  });

  test("does not impose the review input limit on extraction selectors", async () => {
    const oversizedForReview = `FILE:${"s".repeat(1024 * 1024)}\n`;
    let writtenBytes = 0;
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async (_exe, args) => {
        writtenBytes = Buffer.byteLength(
          await fs.readFile(args[args.indexOf("--input") + 1], "utf8"),
          "utf8"
        );
        return { exitCode: 0, stdout: PROMPT2_STDOUT, stderr: "" };
      },
    });

    const result = await client.extractPrompt({
      ...extractRequest,
      selectors: oversizedForReview,
    });

    assert.strictEqual(result.ok, true);
    assert.strictEqual(writtenBytes, Buffer.byteLength(oversizedForReview, "utf8"));
  });

  test("removes both extract inputs before starting the version probe", async () => {
    const created: string[] = [];
    const removed: string[] = [];
    let removedAtProbe: string[] | undefined;
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      tempFiles: {
        open: async (file) => {
          created.push(file);
          return { writeFile: async () => undefined, close: async () => undefined };
        },
        unlink: async (file) => { removed.push(file); },
      },
      runProcess: async (_exe, args) => {
        if (args[0] === "--version") {
          removedAtProbe = [...removed];
          return { exitCode: 0, stdout: "badger v0.3.1-dev\n", stderr: "" };
        }
        return { exitCode: 0, stdout: PROMPT2_STDOUT, stderr: "" };
      },
    });

    const result = await client.extractPrompt(extractRequest);
    assert.ok(result.ok && result.badgerVersion === "v0.3.1-dev");
    assert.strictEqual(created.length, 2);
    assert.deepStrictEqual(removedAtProbe, created);
  });

  test("partial second-input write failure cleans both owned paths", async () => {
    const writes: string[] = [];
    const unlinks: string[] = [];
    let processCalls = 0;
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => {
        processCalls += 1;
        return { exitCode: 0, stdout: PROMPT2_STDOUT, stderr: "" };
      },
      tempFiles: {
        open: async (file) => ({
          writeFile: async () => {
            writes.push(file);
            if (writes.length === 2) {
              throw new Error("disk full");
            }
          },
          close: async () => undefined,
        }),
        unlink: async (file) => {
          unlinks.push(file);
        },
      },
    });

    const result = await client.extractPrompt(extractRequest);

    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.strictEqual(result.kind, "generationFailed");
      assert.ok(result.message.includes("Could not prepare input"));
      assert.ok(result.message.includes("disk full"));
    }
    assert.strictEqual(processCalls, 0);
    assert.strictEqual(writes.length, 2);
    assert.deepStrictEqual(new Set(unlinks), new Set(writes));
  });

  test("empty extract stdout is malformedResult", async () => {
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => ({
        exitCode: 0,
        stdout: "\n  ",
        stderr: "",
      }),
    });
    const result = await client.extractPrompt(extractRequest);
    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.strictEqual(result.kind, "malformedResult");
    }
  });

  test("older CLIs without extract focus map to unsupportedApi", async () => {
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => ({
        exitCode: 1,
        stdout: "",
        stderr: "Error: unknown api flag: --focus\n",
      }),
    });
    const result = await client.extractPrompt(extractRequest);
    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.strictEqual(result.kind, "unsupportedApi");
    }
  });

  test("extract argv includes --root and never relative scope", async () => {
    let args: string[] = [];
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async (_e, a) => {
        if (a[0] === "--version") {
          return { exitCode: 0, stdout: "badger v0.2.8\n", stderr: "" };
        }
        args = [...a];
        return { exitCode: 0, stdout: PROMPT2_STDOUT, stderr: "" };
      },
    });
    await client.extractPrompt({
      projectRoot: "/secret/root",
      scope: "secret/scope",
      request: "goal",
      selectors: "FILE:README.md",
      focus: "design",
    });
    assertRootNoScope(args, "/secret/root", "secret/scope");
  });
});

suite("createBadgerCliClient Deep Review operations", () => {
  test("transports UTF-8 guidance and literal selected paths, then cleans temps", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aibadger-review-"));
    let guidance = "";
    let selectedPaths: unknown;
    let capturedArgs: string[] = [];
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      tmpDir,
      runProcess: async (_exe, args) => {
        if (args[0] === "--version") {
          return { exitCode: 0, stdout: "badger v0.2.8\n", stderr: "" };
        }
        capturedArgs = [...args];
        guidance = await fs.readFile(args[args.indexOf("--input") + 1], "utf8");
        selectedPaths = JSON.parse(
          await fs.readFile(args[args.indexOf("--paths-file") + 1], "utf8")
        );
        return { exitCode: 0, stdout: "standalone review\n", stderr: "" };
      },
    });

    const result = await client.reviewContext({
      repositoryRoot: "/repo/秘密",
      mode: "commit",
      ref: "HEAD~1",
      guidance: "Focus on Unicode: 🦡",
      selectedPaths: ["src/space name.ts", "src/雪.ts", "--literal"],
      maxPayloadBytes: 262144,
      maxFileBytes: 32768,
    });

    assert.deepStrictEqual(result, {
      ok: true,
      prompt: "standalone review\n",
      badgerVersion: "v0.2.8",
    });
    assert.strictEqual(guidance, "Focus on Unicode: 🦡");
    assert.deepStrictEqual(selectedPaths, [
      "src/space name.ts", "src/雪.ts", "--literal",
    ]);
    assert.deepStrictEqual(capturedArgs.slice(0, 6), [
      "api", "review-context", "--root", "/repo/秘密", "--mode", "commit",
    ]);
    assert.deepStrictEqual(
      capturedArgs.slice(capturedArgs.indexOf("--ref"), capturedArgs.indexOf("--ref") + 2),
      ["--ref", "HEAD~1"]
    );
    assert.deepStrictEqual(await fs.readdir(tmpDir), []);
    await fs.rmdir(tmpDir);
  });

  test("omits optional review-context files and flags", async () => {
    let args: string[] = [];
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async (_exe, actual) => {
        if (actual[0] === "--version") {
          return { exitCode: 0, stdout: "badger v0.2.8\n", stderr: "" };
        }
        args = [...actual];
        return { exitCode: 0, stdout: "review", stderr: "" };
      },
    });
    const result = await client.reviewContext({ repositoryRoot: "/repo" });
    assert.strictEqual(result.ok, true);
    assert.deepStrictEqual(args, [
      "api", "review-context", "--root", "/repo", "--mode", "default",
    ]);
  });

  test("transports continuation selectors, limits, and cleans the temp file", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aibadger-cont-"));
    let selectors = "";
    let args: string[] = [];
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      tmpDir,
      runProcess: async (_exe, actual) => {
        if (actual[0] === "--version") {
          return { exitCode: 0, stdout: "badger v0.2.8\n", stderr: "" };
        }
        args = [...actual];
        selectors = await fs.readFile(actual[actual.indexOf("--input") + 1], "utf8");
        return { exitCode: 0, stdout: "supplemental\n", stderr: "warning\n" };
      },
    });
    const result = await client.reviewContinuation({
      repositoryRoot: "/repo",
      selectors: "FILE:src/雪.ts\nNEAR:src/a.ts#run",
      maxPayloadBytes: 65536,
      maxFileBytes: 16384,
    });
    assert.deepStrictEqual(result, {
      ok: true,
      prompt: "supplemental\n",
      badgerVersion: "v0.2.8",
    });
    assert.strictEqual(selectors, "FILE:src/雪.ts\nNEAR:src/a.ts#run");
    assert.ok(args.includes("review-continuation"));
    assert.ok(args.includes("65536"));
    assert.ok(args.includes("16384"));
    assert.deepStrictEqual(await fs.readdir(tmpDir), []);
    await fs.rmdir(tmpDir);
  });

  test("passes ChatGPT FILE fixtures as separate lines in the Deep Review input file", async () => {
    for (const [name, count] of [["lines", 10], ["inline", 16]] as const) {
      const input = await fs.readFile(path.join(__dirname, "../../test/fixtures", `chatgpt-${name}.txt`), "utf8");
      const validation = validateSelectors(input);
      assert.ok(validation.ok);
      if (!validation.ok) { return; }
      let payload: string | undefined;
      let inputPath = "";
      const client = createBadgerCliClient({
        executable: STUB_EXECUTABLE,
        runProcess: async (_exe, args) => {
          if (args[0] === "--version") {
            return { exitCode: 0, stdout: "badger v0.2.8\n", stderr: "" };
          }
          assert.deepStrictEqual(args.slice(0, 2), ["api", "review-continuation"]);
          inputPath = args[args.indexOf("--input") + 1];
          payload = await fs.readFile(inputPath, "utf8");
          return { exitCode: 0, stdout: "supplemental", stderr: "" };
        },
      });
      const result = await continueDeepReview(validation.text, {
        client,
        repositoryRoot: "/repo",
        writeClipboard: async () => {},
        showInformationMessage: () => {},
      });
      assert.notStrictEqual(typeof result, "string");
      assert.strictEqual(payload, validation.text);
      assert.strictEqual(payload!.split("\n").length, count);
      assert.strictEqual(payload!.replace(/\n/g, " "), input.trim().replace(/\r?\n/g, " "));
      await assert.rejects(() => fs.access(inputPath), /ENOENT/);
    }
  });

  test("maps nonzero review failure without leaking content-bearing inputs", async () => {
    const guidance = "secret review guidance";
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => ({
        exitCode: 1,
        stdout: "",
        stderr: "Error: no reviewable changes\n",
      }),
    });
    const result = await client.reviewContext({
      repositoryRoot: "/secret/root",
      guidance,
      selectedPaths: ["secret/file.ts"],
    });
    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.strictEqual(result.kind, "generationFailed");
      assert.ok(result.message.includes("no reviewable changes"));
      assert.ok(!result.message.includes(guidance));
      assert.ok(!result.message.includes("/secret/root"));
      assert.ok(!result.message.includes("secret/file.ts"));
      assert.ok(!result.message.includes("/secret/root"));
    }
  });

  test("redacts repository roots and selected paths echoed by Badger", async () => {
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => ({
        exitCode: 1,
        stdout: "",
        stderr: "Error: /secret/root rejected secret/file.ts\n",
      }),
    });
    const result = await client.reviewContext({
      repositoryRoot: "/secret/root",
      selectedPaths: ["secret/file.ts"],
    });
    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.ok(result.message.includes("[redacted]"));
      assert.ok(!result.message.includes("/secret/root"));
      assert.ok(!result.message.includes("secret/file.ts"));
    }
  });

  test("cancellation reaches the runner and cleans review inputs", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aibadger-cancel-"));
    const controller = new AbortController();
    let guidancePath = "";
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      tmpDir,
      runProcess: async (_exe, args, options) => {
        guidancePath = args[args.indexOf("--input") + 1];
        assert.strictEqual(options?.signal, controller.signal);
        controller.abort();
        return { error: { code: "ABORT_ERR", message: "aborted" } };
      },
    });
    const result = await client.reviewContext({
      repositoryRoot: "/repo",
      guidance: "cancel me",
      signal: controller.signal,
    });
    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.strictEqual(result.kind, "cancelled");
    }
    await assert.rejects(() => fs.access(guidancePath), /ENOENT/);
    assert.deepStrictEqual(await fs.readdir(tmpDir), []);
    await fs.rmdir(tmpDir);
  });

  test("rejects oversized caller-owned review input before process launch", async () => {
    let calls = 0;
    const client = createBadgerCliClient({
      executable: STUB_EXECUTABLE,
      runProcess: async () => {
        calls += 1;
        return { exitCode: 0, stdout: "unexpected", stderr: "" };
      },
    });
    const result = await client.reviewContext({
      repositoryRoot: "/repo",
      guidance: "x".repeat(1024 * 1024 + 1),
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(calls, 0);
    if (!result.ok) {
      assert.ok(result.message.includes("1 MiB"));
    }
  });
});
