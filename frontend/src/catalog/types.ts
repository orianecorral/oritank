export type LoadKind = "external" | "weighted_bodyweight" | "assisted" | "bodyweight" | "timed";

/** One Exercise as `GET /api/catalog` sends it and the phone caches it. */
export type CatalogExercise = {
  id: string;
  name: string;
  parent_id: string | null;
  load_kind: LoadKind;
  load_step: number;
  body_part: string | null;
  equipment: string | null;
  muscles: { target?: string; group?: string; secondary?: string[] };
  steps: { en?: string[]; fr?: string[] };
  tags: string[];
  aliases: string[];
  is_competition_lift: boolean;
  custom: boolean;
  /** Common mistakes, our own text. Absent on rows cached before the Exercise Sheet. */
  mistakes?: { en?: string[]; fr?: string[] };
  /** The Exercise Schema: openly licensed media hot-linked from wger or Wikimedia Commons. */
  media?: SchemaMedia[];
};

export type SchemaMedia = {
  kind: "image" | "video";
  provider: "wger" | "commons";
  url: string;
  thumb_url: string | null;
  licence: string;
  licence_url: string;
  author: string;
  source_url: string;
};

export type CatalogAttribution = { dataset: string; repository: string; licence: string };

export type CatalogResponse = {
  version: string;
  attribution: CatalogAttribution | null;
  exercises: CatalogExercise[];
};
