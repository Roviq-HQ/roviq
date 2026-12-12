import { useRef, useState } from 'react';
import { authFetch, errMessage, sanitizeServiceNames } from './auth-fetch';
import type { TimeRange } from './constants';
import { usePollingEffect } from './polling';

export interface PromResponse<T extends 'matrix' | 'vector'> {
  status: string;
  data?: {
    resultType: T;
    result: Array<{
      metric: Record<string, string>;
      values?: Array<[number, string]>;
      value?: [number, string];
    }>;
  };
  error?: string;
}

export interface SeriesPoint {
  ts: number;
  [key: string]: number;
}

export type MatrixData = PromResponse<'matrix'>['data'];

export function reshapeMatrix(
  matrix: MatrixData,
  legendKey: (m: Record<string, string>) => string,
): { points: SeriesPoint[]; series: string[] } {
  if (!matrix?.result?.length) return { points: [], series: [] };
  const tsSet = new Set<number>();
  const seriesMap = new Map<string, Map<number, number>>();
  for (const row of matrix.result) {
    if (!row.values) continue;
    const key = legendKey(row.metric);
    if (!seriesMap.has(key)) seriesMap.set(key, new Map());
    const inner = seriesMap.get(key);
    if (!inner) continue;
    for (const [ts, val] of row.values) {
      tsSet.add(ts);
      const num = Number.parseFloat(val);
      inner.set(ts, Number.isFinite(num) ? num : 0);
    }
  }
  const series = [...seriesMap.keys()];
  const points = [...tsSet]
    .sort((a, b) => a - b)
    .map((ts) => {
      const point: SeriesPoint = { ts };
      for (const key of series) point[key] = seriesMap.get(key)?.get(ts) ?? 0;
      return point;
    });
  return { points, series };
}

export function formatTime(ts: number, range: TimeRange): string {
  const d = new Date(ts * 1000);
  return range.seconds >= 86400
    ? d.toLocaleString(undefined, {
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export async function fetchRange(
  query: string,
  range: { seconds: number; step: number },
): Promise<PromResponse<'matrix'>> {
  const now = Math.floor(Date.now() / 1000);
  const params = new URLSearchParams({
    endpoint: 'query_range',
    query,
    step: String(range.step),
    start: String(now - range.seconds),
    end: String(now),
  });
  const res = await authFetch(`/api/metrics?${params}`);
  return (await res.json()) as PromResponse<'matrix'>;
}

export async function fetchInstant(query: string): Promise<number | null> {
  const params = new URLSearchParams({ endpoint: 'query', query });
  const res = await authFetch(`/api/metrics?${params}`);
  const body = (await res.json()) as PromResponse<'vector'>;
  // A refused read is a failure, not an empty answer: the caller keeps what it has.
  if (!res.ok) throw new Error(body.error ?? 'metrics query error');
  const first = body.data?.result?.[0]?.value?.[1];
  if (first === undefined) return null;
  const num = Number.parseFloat(first);
  return Number.isFinite(num) ? num : null;
}

export function useRangeQuery(
  query: string | null,
  range: TimeRange,
  refreshMs: number | null,
): { data: MatrixData | null; error: string | null; lastFetchedAt: number | null } {
  const [data, setData] = useState<MatrixData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);
  const seconds = range.seconds;
  const step = range.step;
  // A refused or failed refresh keeps the last data on screen.
  const hasData = useRef(false);

  usePollingEffect(
    async () => {
      if (!query) return;
      try {
        const body = await fetchRange(query, { seconds, step });
        if (body.status !== 'success') {
          if (!hasData.current) setError(body.error ?? 'metrics query error');
          return;
        }
        hasData.current = true;
        setData(body.data ?? null);
        setLastFetchedAt(Date.now());
        setError(null);
      } catch (err) {
        if (!hasData.current) setError(errMessage(err));
      }
    },
    { refreshMs, deps: [query, seconds, step], enabled: !!query },
  );

  return { data, error, lastFetchedAt };
}

export function useInstantQuery(
  query: string,
  refreshMs: number | null,
): { data: number | null; error: string | null; lastFetchedAt: number | null } {
  const [data, setData] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);
  const hasData = useRef(false);

  usePollingEffect(
    async () => {
      try {
        const v = await fetchInstant(query);
        hasData.current = true;
        setData(v);
        setLastFetchedAt(Date.now());
        setError(null);
      } catch (err) {
        if (!hasData.current) setError(errMessage(err));
      }
    },
    { refreshMs, deps: [query] },
  );

  return { data, error, lastFetchedAt };
}

/** One value per value of `label`, from a query grouped by that label. */
export async function fetchInstantByLabel(
  query: string,
  label: string,
): Promise<Map<string, number>> {
  const params = new URLSearchParams({ endpoint: 'query', query });
  const res = await authFetch(`/api/metrics?${params}`);
  const body = (await res.json()) as PromResponse<'vector'>;
  if (!res.ok || body.status !== 'success') {
    throw new Error(body.error ?? 'metrics query error');
  }
  const values = new Map<string, number>();
  for (const row of body.data?.result ?? []) {
    const name = row.metric[label];
    const num = Number.parseFloat(row.value?.[1] ?? '');
    if (name && Number.isFinite(num)) values.set(name, num);
  }
  return values;
}

/**
 * Reads a figure for every value of `label` in one request, where a query per value would
 * cost a request each.
 */
export function useInstantVectorQuery(
  query: string,
  label: string,
  refreshMs: number | null,
): { data: Map<string, number> | null; error: string | null; lastFetchedAt: number | null } {
  const [data, setData] = useState<Map<string, number> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);
  const hasData = useRef(false);

  usePollingEffect(
    async () => {
      try {
        const values = await fetchInstantByLabel(query, label);
        hasData.current = true;
        setData(values);
        setLastFetchedAt(Date.now());
        setError(null);
      } catch (err) {
        if (!hasData.current) setError(errMessage(err));
      }
    },
    { refreshMs, deps: [query, label] },
  );

  return { data, error, lastFetchedAt };
}

/** The HTTP server histogram as the apps export it (`http.server.request.duration`, seconds). */
export const HTTP_SERVER_METRIC = 'http_server_request_duration';
/**
 * The window of every `rate()`. A rate needs two samples in its window and production exports
 * once a minute, so a one-minute window is empty there.
 */
export const RATE_WINDOW = '5m';

/**
 * Builds the queries object for the dashboard. Service names are sanitised
 * (allowlist-only chars) before interpolation: URL state is user-controlled,
 * so a crafted `?svc=foo"})` would otherwise break out of the label selector.
 */
export function buildQueries(services: string[]): Record<string, string> {
  const safe = sanitizeServiceNames(services);
  const svc = safe.length > 0 ? safe.join('|') : '.+';
  const m = (extra = '') => `${HTTP_SERVER_METRIC}_count{service_name=~"${svc}"${extra}}`;
  const b = (extra = '') => `${HTTP_SERVER_METRIC}_bucket{service_name=~"${svc}"${extra}}`;
  const s = (extra = '') => `${HTTP_SERVER_METRIC}_sum{service_name=~"${svc}"${extra}}`;
  const failed = ',http_response_status_code=~"5.."';
  const w = RATE_WINDOW;
  // The histogram is in seconds; the latency panels show milliseconds.
  const quantile = (q: string) =>
    `1000 * histogram_quantile(${q}, sum by (le) (rate(${b()}[${w}])))`;
  return {
    requestRate: `sum by (http_request_method, http_route) (rate(${m()}[${w}]))`,
    errorRate5xx: `sum by (http_request_method, http_route) (rate(${m(failed)}[${w}]))`,
    latencyP50: quantile('0.50'),
    latencyP95: quantile('0.95'),
    latencyP99: quantile('0.99'),
    totalRequests: `sum(${m()}) or vector(0)`,
    totalRequests5m: `sum(increase(${m()}[5m])) or vector(0)`,
    errorPct: `100 * sum(rate(${m(failed)}[${w}])) / clamp_min(sum(rate(${m()}[${w}])), 1) or vector(0)`,
    avgResponseMs: `1000 * sum(rate(${s()}[${w}])) / clamp_min(sum(rate(${m()}[${w}])), 1) or vector(0)`,
    // Each sparkline plots the same function as its parent stat over time.
    totalRequestsSpark: `sum(${m()})`,
    totalRequests5mSpark: `sum(increase(${m()}[5m]))`,
    avgResponseSpark: `1000 * sum(rate(${s()}[${w}])) / clamp_min(sum(rate(${m()}[${w}])), 1)`,
    eventBusEmit: `sum by (subject_prefix) (rate(event_bus_emit_total[${w}]))`,
    eventBusFailed: `sum by (subject_prefix) (rate(event_bus_emit_failed_total[${w}]))`,
  };
}

export function buildLatencyUnion(q: Record<string, string>): string {
  return (
    `label_replace(${q.latencyP50}, "quantile", "p50", "", "") or ` +
    `label_replace(${q.latencyP95}, "quantile", "p95", "", "") or ` +
    `label_replace(${q.latencyP99}, "quantile", "p99", "", "")`
  );
}
