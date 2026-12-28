declare module "subset-font" {
  interface SubsetFontOptions {
    targetFormat?: "sfnt" | "truetype" | "woff" | "woff2";
  }
  export default function subsetFont(
    originalFont: Buffer,
    text: string,
    options?: SubsetFontOptions,
  ): Promise<Buffer>;
}
