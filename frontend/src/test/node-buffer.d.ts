/** The one Node module the test setup imports (the app's tsconfig has no Node types). */
declare module "node:buffer" {
  export const Blob: unknown;
  export const File: unknown;
}
