/** A platform with its own file manager & keys, which the instructions name. */
type SaveFolderPlatform = "linux" | "mac" | "windows";

/** An install with its own save folder: each platform's usual one, or the Windows game on a Mac. */
type SaveFolderInstall = "crossover" | SaveFolderPlatform;

/** The game's save folder for each install (`docs/sync-setup.md` § Save folders). */
const SAVE_FOLDERS: Readonly<Record<SaveFolderInstall, string>> = {
  crossover:
    "~/Library/Application Support/CrossOver/Bottles/Steam/drive_c/users/crossover/AppData/Local/FieldsOfMistria/saves",
  linux:
    "~/.local/share/Steam/steamapps/compatdata/2142790/pfx/drive_c/users/steamuser/AppData/Local/FieldsOfMistria/saves",
  mac: "~/Library/Application Support/FieldsOfMistria/saves",
  windows: String.raw`%LOCALAPPDATA%\FieldsOfMistria\saves`,
};

/** The platform an install's instructions are for. */
const platformOf = (install: SaveFolderInstall): SaveFolderPlatform =>
  install === "crossover" ? "mac" : install;

/** The platform whose copy a surface with no platform picker of its own shows. */
const guessPlatform = (
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
): SaveFolderPlatform => {
  if (userAgent.includes("Macintosh")) {
    return "mac";
  }
  if (userAgent.includes("Linux") || userAgent.includes("X11")) {
    return "linux";
  }
  return "windows";
};

/** An example file name, shown as the folder's contents. */
const AUTOSAVE_EXAMPLE = "game-[numbers]-autosave.sav";

/**
 * Whether a `copy` event copied the folder path: the selection sits inside `path`. A manual copy
 * lifts the drop box's gate the same way the button does.
 */
const copiedFromPath = (selection: null | Selection, path: Node): boolean => {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return false;
  }
  const range = selection.getRangeAt(0);
  return path.contains(range.commonAncestorContainer);
};

export { AUTOSAVE_EXAMPLE, copiedFromPath, guessPlatform, platformOf, SAVE_FOLDERS };
export type { SaveFolderInstall, SaveFolderPlatform };
