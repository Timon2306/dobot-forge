declare module 'opentype.js' {
  export type PathCommand =
    | { type: 'M'; x: number; y: number }
    | { type: 'L'; x: number; y: number }
    | { type: 'Q'; x1: number; y1: number; x: number; y: number }
    | { type: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
    | { type: 'Z' };

  export interface GlyphPath {
    commands: PathCommand[];
  }

  export interface Font {
    getAdvanceWidth(text: string, fontSize: number, options?: { letterSpacing?: number }): number;
    getPath(
      text: string,
      x: number,
      y: number,
      fontSize: number,
      options?: { letterSpacing?: number },
    ): GlyphPath;
  }

  export function parse(buffer: ArrayBuffer): Font;
}
