export function editBuild(
  xml: string,
  edits: ReadonlyArray<Record<string, any>>,
  options?: { gemTable?: unknown }
): string;
export class EditError extends Error {}
