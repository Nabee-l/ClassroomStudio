export interface SourcePatch {
  start: number;
  end: number;
  expected: string;
  replacement: string;
}

export function buildVisualSourcePatches(source: string, edits: unknown[]): SourcePatch[];
export function invertVisualSourcePatches(patches: SourcePatch[]): SourcePatch[];
