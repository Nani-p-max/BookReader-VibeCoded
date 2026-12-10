declare module 'mammoth' {
  export interface MammothResult {
    value: string
    messages: { type: string; message: string }[]
  }

  export interface MammothInput {
    /** Used by Mammoth's browser build */
    arrayBuffer: ArrayBuffer
    /** Used by Mammoth's Node build (e.g. under Vitest); ignored in browsers */
    buffer: Uint8Array
  }

  export function convertToHtml(
    input: MammothInput,
    options?: Record<string, unknown>,
  ): Promise<MammothResult>
}
