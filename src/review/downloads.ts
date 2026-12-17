import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, open, readFile, rename, stat, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve, win32 } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const filename = "badger-prompt.txt";
export const DOWNLOADS_LOCAL_ONLY = "Saving to Downloads requires a supported local VS Code desktop session.";
const downloadsFolderId = "{374DE290-123F-4565-9164-39C4925E467B}";

export function canSaveReviewToDownloads(
  platform: NodeJS.Platform, remoteName: string | undefined, desktop: boolean
): boolean {
  return desktop && !remoteName && ["darwin", "win32", "linux"].includes(platform);
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

export function parseWindowsDownloads(output: string, env: NodeJS.ProcessEnv): string | undefined {
  const value = output.match(/^\s*\{374DE290-123F-4565-9164-39C4925E467B\}\s+(REG_(?:EXPAND_)?SZ)[ \t]+(.+)$/im);
  if (!value) return undefined;
  const folder = value[2].trim();
  return value[1].toUpperCase() === "REG_EXPAND_SZ"
    ? folder.replace(/%([^%]+)%/g, (token, name: string) => {
        const key = Object.keys(env).find((key) => key.toLowerCase() === name.toLowerCase());
        return key ? env[key] ?? token : token;
      })
    : folder;
}

export function parseXdgDownloads(config: string, home: string): string | undefined {
  const entry = config.match(/^[ \t]*XDG_DOWNLOAD_DIR[ \t]*=(.*)$/m);
  if (!entry) return undefined;
  const quoted = entry[1].trim().match(/^"((?:[^"\\]|\\.)*)"$/);
  if (!quoted) throw new Error("Check XDG_DOWNLOAD_DIR in user-dirs.dirs.");
  return quoted[1].replace(/^(?:\$HOME|\$\{HOME\})(?=\/|$)|\\(["\\$`])/g,
    (_token, escaped: string | undefined) => escaped ?? home);
}

export async function resolveDownloadsDirectory(
  platform = process.platform, home = homedir(), env = process.env
): Promise<string> {
  const fallback = "Check that your Downloads folder exists and is writable.";
  const absolute = platform === "win32"
    ? (candidate: string) => win32.isAbsolute(candidate) && win32.parse(candidate).root.length > 1
    : isAbsolute;
  const combine = platform === "win32" ? win32.join : join;
  if (!absolute(home)) throw new Error(fallback);
  let directory = combine(home, "Downloads");

  if (platform === "win32") {
    const systemRoot = env.SystemRoot;
    if (systemRoot && absolute(systemRoot)) {
      const result = await run(win32.join(systemRoot, "System32", "reg.exe"), [
        "query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders",
        "/v", downloadsFolderId,
      ], { windowsHide: true, timeout: 3000 }).catch(() => undefined);
      directory = parseWindowsDownloads(result?.stdout ?? "", env) ?? directory;
    }
  } else if (platform === "linux") {
    const configHome = env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME)
      ? env.XDG_CONFIG_HOME
      : join(home, ".config");
    const config = await readFile(join(configHome, "user-dirs.dirs"), "utf8").catch((error) => {
      if (missing(error)) return "";
      throw new Error("Check that your XDG user-dirs.dirs file is readable.");
    });
    directory = parseXdgDownloads(config, home) ?? directory;
    // XDG uses the home directory itself to mark a user directory as disabled.
    if (isAbsolute(directory) && resolve(directory) === resolve(home)) directory = join(home, "Downloads");
  }

  if (!absolute(directory) || !(await stat(directory).catch(() => undefined))?.isDirectory()) {
    throw new Error(fallback);
  }
  return directory;
}

async function checkDestination(destination: string): Promise<void> {
  const existing = await lstat(destination).catch((error) => {
    if (!missing(error)) throw error;
    return undefined;
  });
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
    throw new Error(`Move the symlink or non-regular entry at "${destination}" and try again.`);
  }
}

export async function writeReviewPrompt(directory: string, payload: string): Promise<string> {
  const destination = join(directory, filename);
  const temporary = join(directory, `.badger-prompt-${randomUUID()}`);
  let created = false;
  try {
    await checkDestination(destination);
    const file = await open(temporary, "wx", 0o600);
    created = true;
    try {
      if (process.platform !== "win32") await file.chmod(0o600);
      await file.writeFile(payload, "utf8");
    } finally {
      await file.close();
    }
    await checkDestination(destination);
    await rename(temporary, destination);
    created = false;
    return destination;
  } catch (error) {
    if (error instanceof Error && !("code" in error)) throw error;
    throw new Error(`Check write access to "${directory}" and close any app using ${filename}, then try again.`);
  } finally {
    if (created) await unlink(temporary).catch(() => undefined);
  }
}

export async function saveLocalReviewPrompt(
  payload: string, remoteName: string | undefined, desktop: boolean
): Promise<string> {
  if (!canSaveReviewToDownloads(process.platform, remoteName, desktop)) {
    throw new Error(DOWNLOADS_LOCAL_ONLY);
  }
  return writeReviewPrompt(await resolveDownloadsDirectory(), payload);
}
