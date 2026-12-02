export function buildModelOf(
  xml: string,
  opts?: { bases?: Record<string, number>; gemTable?: unknown }
): Record<string, any>;
export function summarize(model: Record<string, any>): Record<string, any>;
