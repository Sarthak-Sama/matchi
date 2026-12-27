import type { Evidence } from "../engine/types.js";

// Someone who shows a picture they like would rather have it than an average room, whose numbers are
// all zero. The id is fixed, so writing it twice leaves one.
export const uploadPick = (
  uploadId: string,
  look: { space: string; z: number[]; words: number[] },
): Evidence & { id: string } => ({
  id: `upload:${uploadId}`,
  type: "pick_style",
  strength: "normal",
  source: "tap",
  quote: "the picture I added",
  space: look.space,
  chosen: [{ photo: `upload:${uploadId}`, z: look.z, words: look.words }],
  rejected: [{ photo: "average", z: look.z.map(() => 0), words: look.words.map(() => 0) }],
});
