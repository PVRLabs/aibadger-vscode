import * as assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canSaveReviewToDownloads,
  parseWindowsDownloads,
  parseXdgDownloads,
  resolveDownloadsDirectory,
  saveLocalReviewPrompt,
  writeReviewPrompt,
} from "./downloads";

async function withDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "badger-downloads-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true });
  }
}

suite("review Downloads", () => {
  test("permits supported desktop hosts and rejects remote and web sessions", () => {
    for (const platform of ["darwin", "linux", "win32"] as const) {
      assert.equal(canSaveReviewToDownloads(platform, undefined, true), true);
      for (const remote of ["ssh-remote", "wsl", "dev-container"]) {
        assert.equal(canSaveReviewToDownloads(platform, remote, true), false);
      }
      assert.equal(canSaveReviewToDownloads(platform, undefined, false), false);
    }
    assert.equal(canSaveReviewToDownloads("freebsd", undefined, true), false);
  });

  test("rejects direct remote and web delivery before resolving Downloads", async () => {
    await assert.rejects(saveLocalReviewPrompt("prompt", "ssh-remote", true), /local VS Code desktop/);
    await assert.rejects(saveLocalReviewPrompt("prompt", undefined, false), /local VS Code desktop/);
  });

  test("reads Windows redirected Downloads and expands registry variables case-insensitively", () => {
    const id = "{374DE290-123F-4565-9164-39C4925E467B}";
    assert.equal(parseWindowsDownloads(
      `header\r\n    ${id}    REG_EXPAND_SZ    %userprofile%\\OneDrive\\My Downloads\r\n`,
      { USERPROFILE: "C:\\Users\\Tester" }
    ), "C:\\Users\\Tester\\OneDrive\\My Downloads");
    assert.equal(parseWindowsDownloads(`    ${id}    REG_SZ    D:\\Téléchargements\r\n`, {}), "D:\\Téléchargements");
    assert.equal(parseWindowsDownloads("", {}), undefined);
  });

  test("resolves home Downloads and respects Linux XDG configuration on POSIX", async () => {
    if (process.platform === "win32") return;
    await withDirectory(async (home) => {
      const fallback = join(home, "Downloads");
      const config = join(home, "config");
      const redirected = join(home, "My Downloads");
      await assert.rejects(resolveDownloadsDirectory("darwin", home, {}), /exists and is writable/);
      assert.deepEqual(await readdir(home), []);

      await mkdir(fallback);
      await mkdir(config);
      await mkdir(redirected);
      assert.equal(await resolveDownloadsDirectory("darwin", home, {}), fallback);
      assert.equal(await resolveDownloadsDirectory("linux", home, { XDG_CONFIG_HOME: config }), fallback);
      const configFile = join(config, "user-dirs.dirs");
      await writeFile(configFile, 'XDG_DOWNLOAD_DIR="$HOME/My Downloads"\n');
      assert.equal(await resolveDownloadsDirectory("linux", home, { XDG_CONFIG_HOME: config }), redirected);
      assert.equal(await resolveDownloadsDirectory("linux", home, { XDG_CONFIG_HOME: "config" }), fallback);
      await writeFile(configFile, 'XDG_DOWNLOAD_DIR="$HOME/Uncreated"\n');
      await assert.rejects(resolveDownloadsDirectory("linux", home, { XDG_CONFIG_HOME: config }), /exists and is writable/);
      await assert.rejects(stat(join(home, "Uncreated")), { code: "ENOENT" });
    });
  });

  test("parses XDG values without evaluating shell syntax", () => {
    assert.equal(parseXdgDownloads('XDG_DOWNLOAD_DIR="/mnt/drive/A \\$B"', "/home/user"), "/mnt/drive/A $B");
    assert.equal(parseXdgDownloads('XDG_DOWNLOAD_DIR="${HOME}/Downloads"', "/home/user"), "/home/user/Downloads");
    assert.throws(() => parseXdgDownloads("XDG_DOWNLOAD_DIR=unsafe", "/home/user"), /XDG_DOWNLOAD_DIR/);
  });

  test("replaces the stable file with exact contents and POSIX mode 0600", async () => {
    await withDirectory(async (directory) => {
      const expected = join(directory, "badger-prompt.txt");
      assert.equal(await writeReviewPrompt(directory, "first"), expected);
      const payload = "second — [FILE CONTEXT STATUS]\r\n\0last\n";
      assert.equal(await writeReviewPrompt(directory, payload), expected);
      assert.deepEqual(await readFile(expected), Buffer.from(payload));
      assert.deepEqual(await readdir(directory), ["badger-prompt.txt"]);
      if (process.platform !== "win32") assert.equal((await stat(expected)).mode & 0o777, 0o600);
    });
  });

  test("rejects a non-regular destination or missing Downloads directory", async () => {
    await withDirectory(async (directory) => {
      const destination = join(directory, "badger-prompt.txt");
      await mkdir(destination);
      await assert.rejects(writeReviewPrompt(directory, "prompt"), /non-regular/);
      assert.deepEqual(await readdir(directory), ["badger-prompt.txt"]);
      await assert.rejects(writeReviewPrompt(join(directory, "missing"), "prompt"), /Check write access/);
    });
  });

  test("rejects a symlink without modifying its target on POSIX", async () => {
    if (process.platform === "win32") return;
    await withDirectory(async (directory) => {
      const target = join(directory, "target");
      await writeFile(target, "untouched");
      await symlink(target, join(directory, "badger-prompt.txt"));
      await assert.rejects(writeReviewPrompt(directory, "replacement"), /symlink/);
      assert.equal(await readFile(target, "utf8"), "untouched");
      assert.deepEqual((await readdir(directory)).sort(), ["badger-prompt.txt", "target"]);
    });
  });
});
