import { createHash } from "node:crypto";

import {
  stableStringify,
  type DonorBriefDocument,
} from "@/lib/donor-brief-view";

/**
 * The fingerprint of a Brief document: sha256 of its stable JSON. Two
 * documents with the same hash say exactly the same thing to a donor. The
 * approval screen sends the hash of what the reviewer saw, and the server
 * refuses the approval if the Brief has changed since.
 *
 * Kept apart from lib/donor-brief-view.ts because node:crypto cannot be
 * bundled into the Brief editor, which builds its live preview in the browser.
 */
export function hashBriefDocument(document: DonorBriefDocument) {
  return createHash("sha256").update(stableStringify(document)).digest("hex");
}
