import { EmptyState, Table, Td, Th } from "@/components/save/primitives";
import type { HistoryEntry } from "@/lib/assessment-history";

const WHEN = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  month: "short",
  timeZone: "UTC",
  timeZoneName: "short",
  year: "numeric",
});

/** A permanent record in words: what happened, who did it, when and why. */
export function HistoryTable({
  empty,
  entries,
}: {
  empty: string;
  entries: HistoryEntry[];
}) {
  if (entries.length === 0) {
    return <EmptyState description={empty} title="Nothing recorded yet" />;
  }

  return (
    <div className="max-h-[32rem] overflow-auto">
      <Table>
        <thead>
          <tr>
            <Th>When</Th>
            <Th>What</Th>
            <Th>By</Th>
            <Th>Reason</Th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id}>
              <Td numeric>{WHEN.format(new Date(entry.at))}</Td>
              <Td>
                <span className="font-medium text-ink-900">{entry.what}</span>
                {entry.detail ? (
                  <p className="mt-0.5 text-caption text-ink-500">
                    {entry.detail}
                  </p>
                ) : null}
              </Td>
              <Td>{entry.by}</Td>
              <Td>{entry.reason ?? "—"}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}
