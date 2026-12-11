/**
 * Where the open block shows its Exercise Schema thumbnail. The thumbnail component comes
 * with the Exercise Sheet (#32); whichever of #29 and #32 merges second renders it here.
 */
export function SchemaSlot({ exerciseId }: { exerciseId: string }) {
  return <div data-schema-slot={exerciseId} hidden />;
}
