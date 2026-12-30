// The part of fontkit that the builder uses. Declaring it here, as `subset-font.d.ts` does, lets the
// root lint run type-check the builder on a checkout without this package's dependencies.
declare module "fontkit" {
  interface Font {
    hasGlyphForCodePoint: (codePoint: number) => boolean;
  }
  interface FontCollection {
    fonts: Font[];
  }
  function create(buffer: Buffer, postscriptName?: string): Font | FontCollection;
}
