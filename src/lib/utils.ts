// The shadcn-svelte `utils` alias target (components.json). Keep this file to what the
// `components/ui/` code imports; general helpers belong in `utils/`, and the pipeline must not
// import this file, since it pulls `clsx` & `tailwind-merge` into Node.
import { clsx } from "clsx";
import type { ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

type WithElementRef<Props, Ref extends HTMLElement = HTMLElement> = {
  readonly ref?: null | Ref;
} & Props;

type WithoutChildrenOrChild<Props> = Omit<Props, "child" | "children">;
const cn = (...inputs: readonly ClassValue[]): string => twMerge(clsx(inputs));

export { cn };
export type { WithElementRef, WithoutChildrenOrChild };
