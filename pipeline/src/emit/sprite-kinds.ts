import { join } from "node:path";

const PNG_EXTENSION = ".png";

const ITEM_SPRITE_SEARCH_DIRS = [
  join("animations", "Item Icons"),
  join("animations", "Placeables"),
  join("animations", "Player"),
];

const VILLAGER_SPRITE_SEARCH_DIRS = [join("animations", "UI NEW", "Generic", "Icons", "NPC")];

/** Archive prefixes for a kind's search directories. Since 1.0.9, entries sit at the archive root. */
const zipSearchPrefixes = (kind: Readonly<{ searchDirs: readonly string[] }>): string[] =>
  kind.searchDirs.map((dir) => `${dir.replaceAll("\\", "/")}/`);

/** Recognizes the game's on-disk sprite filenames for one entity kind and how to file its output. */
interface SpriteKind {
  /** Returns the sprite name (filename minus `.png`) if `basename` is a sprite this kind owns. */
  readonly matchesFilename: (basename: string) => boolean;
  /** Subdirectory of the sprites output root this kind's converted files are staged under. */
  readonly outputSubdir: string;
  readonly searchDirs: readonly string[];
}

const ITEM_SPRITE_KIND: SpriteKind = {
  matchesFilename: (basename) =>
    basename.startsWith("spr_ui_item_") && !basename.endsWith("_outline.png"),
  outputSubdir: "items",
  searchDirs: ITEM_SPRITE_SEARCH_DIRS,
};

const VILLAGER_SPRITE_KIND: SpriteKind = {
  matchesFilename: (basename) => !basename.endsWith("_outline.png"),
  outputSubdir: "villagers",
  searchDirs: VILLAGER_SPRITE_SEARCH_DIRS,
};

/** Where Everything's other kinds keep their icons: the item icons, then the menu art. */
// "Item Icons" includes Archaeology, home of the one reviewed cosmetic exception's artifact icon.
const ENTITY_SPRITE_SEARCH_DIRS = [join("animations", "Item Icons"), join("animations", "UI NEW")];

const ENTITY_SPRITE_KIND: SpriteKind = {
  matchesFilename: (basename) => !basename.endsWith("_outline.png"),
  outputSubdir: "",
  searchDirs: ENTITY_SPRITE_SEARCH_DIRS,
};

export {
  ENTITY_SPRITE_KIND,
  ITEM_SPRITE_KIND,
  PNG_EXTENSION,
  VILLAGER_SPRITE_KIND,
  zipSearchPrefixes,
};
export type { SpriteKind };
