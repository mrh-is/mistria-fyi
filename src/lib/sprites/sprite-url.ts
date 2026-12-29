/**
 * The sprite base URL, resolved once at build time by `resolveSpriteAssetBase`: the production R2
 * bucket, or the `PUBLIC_ASSET_ORIGIN` override for local development. `vite.config.ts` defines it
 * so the sprite URLs and the CSP's `img-src` always agree.
 */
declare const SPRITE_ASSET_BASE: string;

/**
 * Bump only when an existing sprite's pixels change (not for newly-added sprites). Objects are
 * overwritten in place at a stable, entity-ID-keyed path, so this query parameter is what busts
 * the edge cache and the service worker's cache on a pixel change.
 */
const spriteGeneration = 2;

/**
 * Each entity kind's directory under `sprites/`, so kinds can't shadow one another. An entity ID
 * may hold a slash (`alpaca/white`), which nests its object one level deeper.
 */
const SPRITE_KINDS = [
  "animal-cosmetics",
  "animal-variants",
  "cosmetics",
  "items",
  "mount-appearances",
  "mount-perks",
  "pet-cosmetics",
  "pet-skins",
  "spells",
  "villagers",
] as const;

type SpriteKind = (typeof SPRITE_KINDS)[number];

/** One sprite: the entity kind's directory & the entity's own ID. */
interface SpriteRef {
  readonly id: string;
  readonly kind: SpriteKind;
}

const spriteUrl = ({ id, kind }: SpriteRef): string =>
  `${SPRITE_ASSET_BASE}/sprites/${kind}/${id}.webp?g=${String(spriteGeneration)}`;

const itemSprite = (itemId: string): SpriteRef => ({ id: itemId, kind: "items" });

const itemSpriteUrl = (itemId: string): string => spriteUrl(itemSprite(itemId));

const villagerSpriteUrl = (villagerId: string): string =>
  spriteUrl({ id: villagerId, kind: "villagers" });

export { itemSprite, itemSpriteUrl, SPRITE_KINDS, spriteUrl, villagerSpriteUrl };
export type { SpriteKind, SpriteRef };
