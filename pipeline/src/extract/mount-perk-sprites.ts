import type { TrackerData } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable } from "#lib/utils/mutable.js";

import { expectArray, expectNonEmptyString, expectRecord, tableAt } from "../data-shapes.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";

const addMountPerkIcons = (
  menu: Readonly<Record<string, unknown>>,
  sourcePath: string,
  icons: Mutable<Map<string, string>>,
): void => {
  const tierEntries = Object.entries(menu).filter(([key]) => key.startsWith("tier_"));
  for (const [key, value] of tierEntries) {
    for (const [index, entry] of expectArray(value, {
      fieldPath: key,
      sourcePath,
    }).entries()) {
      const fieldPath = `${key}[${index}]`;
      const record = expectRecord(entry, { fieldPath, sourcePath });
      const perk = expectNonEmptyString(record.perk, {
        fieldPath: `${fieldPath}.perk`,
        sourcePath,
      });
      if (icons.has(perk)) {
        throw new Error(`Duplicate mount perk "${perk}" in ${sourcePath}`);
      }
      icons.set(
        perk,
        expectNonEmptyString(record.icon, { fieldPath: `${fieldPath}.icon`, sourcePath }),
      );
    }
  }
};

const readMountPerkIcons = (menu: Readonly<Record<string, unknown>>, sourcePath: string) => {
  const icons = new Map<string, string>();
  addMountPerkIcons(menu, sourcePath, icons);
  return icons;
};

const readMountPerkMenu = (fiddle: ParsedGameData, sourcePath: string) => {
  const ui = expectRecord(tableAt(fiddle, "ui")?.skill_menu, {
    fieldPath: "skill_menu",
    sourcePath,
  });
  return expectRecord(ui.mount, { fieldPath: "mount", sourcePath });
};

const mountPerkCandidates = (
  fiddle: ParsedGameData,
  trackerData: TrackerData,
): Record<string, readonly string[]> => {
  const sourcePath = sourceFileFor(fiddle, "ui.skill_menu.mount");
  const menu = readMountPerkMenu(fiddle, sourcePath);
  const icons = readMountPerkIcons(menu, sourcePath);
  return Object.fromEntries(
    Object.keys(trackerData.mount.perks).map((id) => {
      const icon = icons.get(id);
      if (!hasText(icon)) {
        throw new Error(`Mount perk "${id}" has no icon in ${sourcePath}`);
      }
      return [id, [icon]];
    }),
  );
};

export { mountPerkCandidates };
