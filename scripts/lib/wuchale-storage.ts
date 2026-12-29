import path from "node:path";

import { getKey } from "wuchale";
import type { Item, StorageFactory } from "wuchale";

import {
  anything,
  arrayOf,
  nullable,
  object,
  optional,
  parseJson,
  recordOf,
  string,
} from "#scripts/lib/check-json";
import type { Check } from "#scripts/lib/check-json";

type Row = { translations: Record<string, string | string[]> } & Omit<Item, "translations">;

type FileRef = Item["references"][number];
type FileRefEntry = NonNullable<FileRef["refs"][number]>;

const placeholder: Check<[string, string]> = (value, location) => {
  const entries = arrayOf(string)(value, location);
  return [string(entries[0], `${location}[0]`), string(entries[1], `${location}[1]`)];
};

const rows = arrayOf(
  object<Row>({
    attribs: recordOf(anything),
    context: optional(string),
    references: arrayOf(
      object<FileRef>({
        file: string,
        refs: arrayOf(
          nullable(
            object<FileRefEntry>({ link: optional(string), placeholders: arrayOf(placeholder) }),
          ),
        ),
      }),
    ),
    translations: recordOf((value, location) =>
      typeof value === "string" ? value : arrayOf(string)(value, location),
    ),
    urlAdapters: arrayOf(string),
  }),
);

const compare = (left: string, right: string): number =>
  left < right ? -1 : Number(left !== right);

/** The catalog's rows, one group per shard, sorted so that saving is deterministic. */
const partition = (
  items: Item[],
  { identity, shardFor, shards }: Partitioning,
): Map<string, Row[]> => {
  const partitions = new Map<string, Row[]>(shards.map((shard) => [shard, []]));
  for (const item of items.toSorted((left, right) => compare(identity(left), identity(right)))) {
    partitions.get(shardFor(item))?.push({
      ...item,
      references: item.references.toSorted((left, right) => compare(left.file, right.file)),
      translations: Object.fromEntries(item.translations),
    });
  }
  return partitions;
};

interface Partitioning {
  /** An item's unique key, from its source message & context. */
  identity: (item: Item) => string;
  shardFor: (item: Item) => string;
  shards: string[];
}

/** Every item in the shards' contents, refusing a duplicate or an item in the wrong shard. */
const mergeShards = (
  contents: { content: null | string; file: string; shard: string }[],
  { identity, shardFor }: Partitioning,
): Item[] => {
  const items = new Map<string, Item>();
  for (const { content, file, shard } of contents) {
    for (const row of content === null ? [] : parseJson(content, file, rows)) {
      const item = { ...row, translations: new Map(Object.entries(row.translations)) };
      const id = identity(item);
      if (items.has(id) || shard !== shardFor(item)) {
        throw new Error(
          items.has(id)
            ? `Duplicate catalog entry in ${file}: ${id}`
            : `Catalog entry is in the wrong shard: ${id}`,
        );
      }
      items.set(id, item);
    }
  }
  return [...items.values()];
};

export const partitionedStorage =
  (shards: string[], shardFor: (item: Item) => string): StorageFactory =>
  ({ fs, localesDir, root, sourceLocale }) => {
    const directory = path.resolve(root, localesDir);
    const files = shards.map((shard) => ({ file: path.join(directory, `${shard}.json`), shard }));
    const identity = (item: Item) => {
      const source = item.translations.get(sourceLocale);
      if (source === undefined || source.length === 0) {
        throw new Error(`Missing source message in ${directory}`);
      }
      return getKey(source, item.context);
    };
    const partitioning = { identity, shardFor, shards };
    const paths = files.map(({ file }) => file);
    return {
      files: paths,
      key: JSON.stringify(paths.toSorted()),
      load: async () =>
        mergeShards(
          await Promise.all(
            files.map(async ({ file, shard }) => ({ content: await fs.read(file), file, shard })),
          ),
          partitioning,
        ),
      async save(items) {
        const partitions = partition(items, partitioning);
        await fs.mkdir(directory);
        await Promise.all(
          files.map(async ({ file, shard }) => {
            const content = `${JSON.stringify(partitions.get(shard), null, 2)}\n`;
            if ((await fs.read(file)) !== content) {
              await fs.write(file, content);
            }
          }),
        );
      },
    };
  };
