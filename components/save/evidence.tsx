import { Badge } from "@/components/save/primitives";
import {
  AI_LABEL,
  AI_NOTE,
  EVIDENCE_CLASSES,
  type EvidenceClass,
} from "@/lib/evidence-classes";

/** Says which class of evidence a section holds (decision E-1). */
export function EvidenceTag({ kind }: { kind: EvidenceClass }) {
  const evidence = EVIDENCE_CLASSES[kind];

  return (
    <span className="mt-2 inline-block" title={evidence.description}>
      <Badge tone="neutral">Evidence: {evidence.label}</Badge>
    </span>
  );
}

/** Marks anything an AI model produced (decision P-2). */
export function AiTag() {
  return (
    <span className="mt-2 inline-block" title={AI_NOTE}>
      <Badge tone="brass">{AI_LABEL}</Badge>
    </span>
  );
}
