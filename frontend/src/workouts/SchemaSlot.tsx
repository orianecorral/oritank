import { SchemaThumb } from "../catalog/SchemaThumb";

/** The open block's Exercise Schema: a credited thumbnail that opens the Exercise Sheet. */
export function SchemaSlot({ exerciseId }: { exerciseId: string }) {
  return <SchemaThumb exerciseId={exerciseId} />;
}
