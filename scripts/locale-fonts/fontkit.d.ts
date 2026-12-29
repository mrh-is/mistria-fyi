// The part of fontkit that the builder uses. Declaring it here, as `subset-font.d.ts` does, lets the
// root lint run type-check the builder on a checkout without this package's dependencies.
declare module "fontkit" {
  export interface Font {
    hasGlyphForCodePoint: (codePoint: number) => boolean;
  }
  export interface FontCollection {
    fonts: Font[];
  }
  export function create(buffer: Buffer, postscriptName?: string): Font | FontCollection;
}
