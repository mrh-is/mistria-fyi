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

export const partitionedStorage =
  (shards: string[], shardFor: (item: Item) => string): StorageFactory =>
  ({ fs, localesDir, root, sourceLocale }) => {
    const directory = path.resolve(root, localesDir);
    const files = shards.map((shard) => path.join(directory, `${shard}.json`));
    const identity = (item: Item) => {
      const source = item.translations.get(sourceLocale);
      if (source === undefined || source.length === 0) {
        throw new Error(`Missing source message in ${directory}`);
      }
      return getKey(source, item.context);
    };
    return {
      files,
      key: JSON.stringify(files.toSorted()),
      async load() {
        const items = new Map<string, Item>();
        const contents = await Promise.all(files.map(async (file) => fs.read(file)));
        for (const [index, file] of files.entries()) {
          const content = contents[index];
          for (const row of content === null ? [] : parseJson(content, file, rows)) {
            const item = { ...row, translations: new Map(Object.entries(row.translations)) };
            const id = identity(item);
            if (items.has(id)) {
              throw new Error(`Duplicate catalog entry in ${file}: ${id}`);
            }
            if (file !== path.join(directory, `${shardFor(item)}.json`)) {
              throw new Error(`Catalog entry is in the wrong shard: ${id}`);
            }
            items.set(id, item);
          }
        }
        return [...items.values()];
      },
      async save(items) {
        const partitions = new Map<string, Row[]>(shards.map((shard) => [shard, []]));
        for (const item of items.toSorted((left, right) =>
          compare(identity(left), identity(right)),
        )) {
          partitions.get(shardFor(item))?.push({
            ...item,
            references: item.references.toSorted((left, right) => compare(left.file, right.file)),
            translations: Object.fromEntries(item.translations),
          });
        }
        await fs.mkdir(directory);
        await Promise.all(
          shards.map(async (shard, index) => {
            const file = files[index];
            const content = `${JSON.stringify(partitions.get(shard), null, 2)}\n`;
            if ((await fs.read(file)) !== content) {
              await fs.write(file, content);
            }
          }),
        );
      },
    };
  };
