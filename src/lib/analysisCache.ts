import type { AnalysisCacheEntry } from "../types";

export const ANALYZER_VERSION = "browser-statistics-v2";

const analysisCache = new Map<string, AnalysisCacheEntry>();

export function getAnalysisCacheKey(sourceId: string): string {
  return `${sourceId}|${ANALYZER_VERSION}`;
}

export function getCachedAnalysis(sourceId: string): AnalysisCacheEntry | null {
  return analysisCache.get(getAnalysisCacheKey(sourceId)) ?? null;
}

export function setCachedAnalysis(entry: AnalysisCacheEntry): void {
  analysisCache.set(getAnalysisCacheKey(entry.sourceId), entry);
}

export function clearAnalysisCache(sourceId?: string): void {
  if (!sourceId) {
    analysisCache.clear();
    return;
  }
  analysisCache.delete(getAnalysisCacheKey(sourceId));
}
