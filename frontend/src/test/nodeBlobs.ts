import { Blob as NodeBlob, File as NodeFile } from "node:buffer";

// fake-indexeddb clones with Node's structuredClone, which keeps Node's Blobs but empties
// jsdom's: the Lift Video queue (#40) keeps originals as Blobs in Dexie. Import this first in a
// test file that stores Blobs. Not global: Vitest's jsdom Request reads only jsdom Blobs, so a
// test that sends a File through fetch (Program Import) must keep jsdom's.
globalThis.Blob = NodeBlob as unknown as typeof Blob;
globalThis.File = NodeFile as unknown as typeof File;
