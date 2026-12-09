/**
 * A label's `options`: which surfaces it can be used on. Stored as an object
 * (or a JSON string) keyed post, feature_request, roadmap, knowledge_base;
 * a missing key reads as off, as in the dashboard.
 */

export type LabelOptions = Record<string, unknown>;

export function parseLabelOptions(o: unknown): LabelOptions {
  if (!o) return {};
  if (typeof o === "string") {
    try {
      const parsed = JSON.parse(o);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof o === "object" && !Array.isArray(o) ? (o as LabelOptions) : {};
}

export function appliesTo(options: unknown) {
  const o = parseLabelOptions(options);
  return {
    posts: !!o.post,
    feature_requests: !!o.feature_request,
    roadmap: !!o.roadmap,
    articles: !!o.knowledge_base,
  };
}
