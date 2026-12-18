import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

const packageJson = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../package.json"), "utf8")
) as {
  contributes: {
    commands?: Array<{ command?: string; title?: string; icon?: unknown; enablement?: string }>;
    menus?: {
      "scm/resourceState/context"?: Array<{ command?: string; when?: string; group?: string }>;
      "scm/sourceControl"?: Array<{ command?: string; when?: string; group?: string }>;
      "scm/resourceGroup/context"?: Array<{ command?: string; when?: string; group?: string }>;
      "scm/title"?: Array<{ command?: string; when?: string; group?: string }>;
      "view/title"?: Array<{ command?: string; when?: string; group?: string }>;
      commandPalette?: Array<{ command?: string; when?: string }>;
    };
  };
};

suite("reviewSelectedChanges SCM menu manifest contract", () => {
  test("is contributed to SCM resource states gated only by scmProvider == git", () => {
    const commands = packageJson.contributes.commands;
    assert.ok(commands?.some(
      (item) =>
        item.command === "aiBadger.reviewSelectedChanges" &&
        item.title === "AI Badger: Copy Selected Changes for Review"
    ));

    const contextMenus = packageJson.contributes.menus?.["scm/resourceState/context"];
    const menuItem = contextMenus?.find(
      (item) => item.command === "aiBadger.reviewSelectedChanges"
    );
    assert.ok(menuItem, "reviewSelectedChanges should be in the SCM resource context menu");
    assert.equal(menuItem.when, "scmProvider == git",
      "the SCM menu must gate only on scmProvider, which the SCM view sets; " +
      "resourceScheme is set by Explorer/editor focus and is false when the " +
      "Source Control view opens first");
  });

  test("is hidden from the command palette", () => {
    const palette = packageJson.contributes.menus?.commandPalette;
    assert.ok(palette?.some(
      (item) => item.command === "aiBadger.reviewSelectedChanges" && item.when === "false"
    ));
  });

  test("contributes repository review actions only to Git Source Control", () => {
    const commands = packageJson.contributes.commands;
    assert.ok(commands?.some(
      (item) => item.command === "aiBadger.copyAllChangesForReview" &&
        item.title === "AI Badger: Copy All Changes for Review"
    ));
    assert.ok(commands?.some(
      (item) => item.command === "aiBadger.deepReview" &&
        item.title === "AI Badger: Deep Review"
    ));
    assert.ok(commands?.some(
      (item) => item.command === "aiBadger.copyWorkspaceChangesForReview" &&
        item.title === "AI Badger: Copy Workspace Changes for Review"
    ));
    const sourceControlMenus = packageJson.contributes.menus?.["scm/sourceControl"];
    assert.ok(sourceControlMenus);
    for (const command of ["aiBadger.copyAllChangesForReview", "aiBadger.deepReview"]) {
      const item: { command?: string; when?: string; group?: string } | undefined =
        sourceControlMenus?.find((candidate) => candidate.command === command);
      assert.equal(item?.when, "scmProvider == git");
    }
    const titleMenus = packageJson.contributes.menus?.["scm/title"];
    assert.ok(titleMenus?.some((item) => item.command === "aiBadger.copyAllChangesForReview"));
    assert.ok(titleMenus?.some((item) => item.command === "aiBadger.deepReview"));
    assert.ok(titleMenus?.some((item) =>
      item.command === "aiBadger.copyWorkspaceChangesForReview" &&
      item.when === "!scmProvider" &&
      item.group === "navigation@92"
    ), "workspace review must appear only in the aggregate SCM title context");
    assert.equal(sourceControlMenus.some((item) =>
      item.command === "aiBadger.copyWorkspaceChangesForReview"
    ), false, "workspace review must not render on every repository row");
    assert.ok(packageJson.contributes.menus?.commandPalette?.some((item) =>
      item.command === "aiBadger.copyWorkspaceChangesForReview" && item.when === undefined
    ));
    const groupMenus = packageJson.contributes.menus?.["scm/resourceGroup/context"];
    assert.equal(
      groupMenus?.find((item) => item.command === "aiBadger.copyAllChangesForReview")?.group,
      "inline@90"
    );
    assert.equal(
      groupMenus?.find((item) => item.command === "aiBadger.deepReview")?.group,
      "inline@91"
    );
    assert.equal(
      groupMenus?.filter((item) => item.command === "aiBadger.copyAllChangesForReview").length,
      2
    );
    assert.equal(
      groupMenus?.filter((item) => item.command === "aiBadger.deepReview").length,
      2
    );
    assert.ok(groupMenus?.some(
      (item) => item.command === "aiBadger.copyAllChangesForReview" &&
        item.group === "navigation@90"
    ));
    assert.ok(groupMenus?.some(
      (item) => item.command === "aiBadger.deepReview" &&
        item.group === "navigation@91"
    ));
  });
});

suite("review Save menus", () => {
  test("places the download icon immediately after workspace Copy on local desktops", () => {
    const { commands, menus } = packageJson.contributes;
    const command = "aiBadger.saveWorkspaceChangesForReview";
    const local = "!isWeb && !remoteName && (isMac || isWindows || isLinux)";
    const save = commands?.find((item) => item.command === command);
    assert.equal(save?.title, "AI Badger: Save Workspace Changes for Review");
    assert.equal(save?.icon, "$(download)");
    assert.equal(save?.enablement, local);
    const entries = Object.entries(menus ?? {}).flatMap(([menu, items]) =>
      items.filter((item) => item.command === command).map((item) => ({ menu, ...item }))
    );
    assert.deepEqual(entries, [
      { menu: "scm/title", command, when: `!scmProvider && ${local}`, group: "navigation@93" },
      { menu: "commandPalette", command, when: local },
    ]);
  });

  test("shows a download button for a single Git repository on local desktops", () => {
    const { commands, menus } = packageJson.contributes;
    const command = "aiBadger.saveAllChangesForReview";
    assert.equal(commands?.find((item) => item.command === command)?.icon, "$(download)");
    assert.deepEqual(menus?.["scm/title"]?.filter((item) => item.command === command), [{
      command,
      when: "scmProvider == git && !isWeb && !remoteName && (isMac || isWindows || isLinux)",
      group: "navigation@93",
    }]);
    const selected = "aiBadger.saveSelectedChangesForReview";
    assert.equal(commands?.find((item) => item.command === selected)?.icon, undefined);
    assert.ok(!menus?.["scm/title"]?.some((item) => item.command === selected));
  });

  test("offers Save in the matching local desktop review menus", () => {
    const equivalents = new Map([
      ["aiBadger.reviewSelectedChanges", "aiBadger.saveSelectedChangesForReview"],
      ["aiBadger.copyAllChangesForReview", "aiBadger.saveAllChangesForReview"],
      ["aiBadger.copyWorkspaceChangesForReview", "aiBadger.saveWorkspaceChangesForReview"],
    ]);
    for (const items of Object.values(packageJson.contributes.menus ?? {})) {
      for (const copy of items) {
        const saveCommand = equivalents.get(copy.command ?? "");
        if (!saveCommand || ("group" in copy && copy.group?.startsWith("inline@"))) continue;
        const save = items.find((item) => item.command === saveCommand);
        assert.ok(save, saveCommand);
        if (copy.when === "false") {
          assert.equal(save.when, "false");
        } else {
          assert.match(save.when ?? "", /!isWeb && !remoteName/);
          if (copy.when) assert.ok(save.when?.startsWith(copy.when + " &&"));
        }
      }
    }
  });
});
