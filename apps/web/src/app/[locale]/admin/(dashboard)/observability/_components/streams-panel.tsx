'use client';

import { Info } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useMemo } from 'react';
import type { TimeRange } from '../_lib/constants';
import { METRIC_INFO } from '../_lib/metric-descriptions';
import {
  RATE_WINDOW,
  reshapeMatrix,
  type SeriesPoint,
  useInstantVectorQuery,
  useRangeQuery,
} from '../_lib/prom';
import { PanelShell } from './panel-shell';

const ResponsiveContainer = dynamic(() => import('recharts').then((m) => m.ResponsiveContainer), {
  ssr: false,
});
const AreaChart = dynamic(() => import('recharts').then((m) => m.AreaChart), { ssr: false });
const Area = dynamic(() => import('recharts').then((m) => m.Area), { ssr: false });

interface StreamsPanelProps {
  range: TimeRange;
  refreshMs: number | null;
}

const BY_STREAM = 'by (stream_name)';
// One request per figure for all streams: a request per stream and figure grew with the
// number of streams and reached the request limit.
const STREAM_QUERIES = {
  messages: `sum ${BY_STREAM} (jetstream_stream_total_messages)`,
  bytes: `sum ${BY_STREAM} (jetstream_stream_total_bytes)`,
  consumers: `sum ${BY_STREAM} (jetstream_stream_consumer_count)`,
  pending: `sum ${BY_STREAM} (jetstream_consumer_num_pending)`,
  maxPending: `max ${BY_STREAM} (jetstream_consumer_num_pending)`,
  redelivered5m: `sum ${BY_STREAM} (increase(jetstream_consumer_num_redelivered[5m]))`,
  rate: `sum ${BY_STREAM} (rate(jetstream_stream_total_messages[${RATE_WINDOW}]))`,
} as const;
const STREAM_LABEL = 'stream_name';

export function StreamsPanel({ range, refreshMs }: StreamsPanelProps) {
  const {
    data: messages,
    error,
    lastFetchedAt,
  } = useInstantVectorQuery(STREAM_QUERIES.messages, STREAM_LABEL, refreshMs);
  const { data: bytes } = useInstantVectorQuery(STREAM_QUERIES.bytes, STREAM_LABEL, refreshMs);
  const { data: consumers } = useInstantVectorQuery(
    STREAM_QUERIES.consumers,
    STREAM_LABEL,
    refreshMs,
  );
  const { data: pending } = useInstantVectorQuery(STREAM_QUERIES.pending, STREAM_LABEL, refreshMs);
  const { data: maxPending } = useInstantVectorQuery(
    STREAM_QUERIES.maxPending,
    STREAM_LABEL,
    refreshMs,
  );
  const { data: redelivered5m } = useInstantVectorQuery(
    STREAM_QUERIES.redelivered5m,
    STREAM_LABEL,
    refreshMs,
  );
  const { data: rateMatrix } = useRangeQuery(STREAM_QUERIES.rate, range, refreshMs);

  // The stream names come from the message-count read: every stream reports that gauge.
  const streams = useMemo<string[]>(
    () => (messages ? [...messages.keys()].sort() : []),
    [messages],
  );
  const sparks = useMemo(
    () => (rateMatrix ? reshapeMatrix(rateMatrix, (metric) => metric[STREAM_LABEL] ?? '') : null),
    [rateMatrix],
  );

  const isLoading = messages === null && error === null;
  const isEmpty = !isLoading && error === null && streams.length === 0;

  return (
    <PanelShell
      title={METRIC_INFO.jetstreamStreams.title}
      description={METRIC_INFO.jetstreamStreams.description}
      lastFetchedAt={lastFetchedAt}
    >
      {error ? (
        <div className="flex h-full min-h-[200px] items-center justify-center px-4 text-center text-xs text-destructive">
          {error}
        </div>
      ) : isLoading ? (
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[160px] animate-pulse rounded-md border bg-muted/30" />
          ))}
        </div>
      ) : isEmpty ? (
        <EmptyState />
      ) : (
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {streams.map((name) => (
            <StreamCard
              key={name}
              name={name}
              messages={messages?.get(name) ?? null}
              bytes={bytes?.get(name) ?? null}
              consumers={consumers?.get(name) ?? null}
              pending={pending?.get(name) ?? null}
              maxPending={maxPending?.get(name) ?? null}
              redelivered5m={redelivered5m?.get(name) ?? null}
              spark={sparks?.series.includes(name) ? sparks.points : null}
            />
          ))}
        </div>
      )}
    </PanelShell>
  );
}

function EmptyState() {
  return (
    <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-2 px-6 py-8 text-center">
      <Info className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
      <div className="text-sm font-medium">No JetStream metrics found in OpenObserve</div>
      <div className="max-w-md text-xs text-muted-foreground">
        No <code className="rounded bg-muted px-1 py-0.5 text-[11px]">jetstream_*</code> series have
        been exported yet. They appear here once the api-gateway is running and connected to NATS.
      </div>
    </div>
  );
}

interface StreamCardProps {
  name: string;
  messages: number | null;
  bytes: number | null;
  consumers: number | null;
  pending: number | null;
  maxPending: number | null;
  redelivered5m: number | null;
  /** The rate series of every stream; this card draws the key named after its stream. */
  spark: SeriesPoint[] | null;
}

function StreamCard({
  name,
  messages,
  bytes,
  consumers,
  pending,
  maxPending,
  redelivered5m,
  spark,
}: StreamCardProps) {
  const hasSpark = spark !== null && spark.length > 0;

  const health = computeHealth(maxPending, redelivered5m);

  return (
    <div className="flex flex-col rounded-md border bg-card p-3 text-card-foreground shadow-sm">
      <div className="flex items-center gap-2">
        <StreamHealthBadge level={health} />
        <span className="flex-1 truncate text-base font-semibold" title={name}>
          {name}
        </span>
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-3xl font-semibold tabular-nums">{formatCount(messages)}</span>
        <span className="text-xs text-muted-foreground">messages</span>
      </div>
      <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
        <Stat label="Bytes" value={formatBytes(bytes)} />
        <Stat label="Consumers" value={formatCount(consumers)} />
        <Stat label="Pending" value={formatCount(pending)} />
      </dl>
      {hasSpark && spark ? (
        <div className="mt-2 h-10">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={spark} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
              <Area
                type="monotone"
                dataKey={name}
                stroke="var(--color-primary)"
                fill="var(--color-primary)"
                fillOpacity={0.2}
                strokeWidth={1.5}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="mt-2 h-10" aria-hidden="true" />
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="truncate text-[10px] uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd className="truncate font-medium tabular-nums">{value}</dd>
    </div>
  );
}

type HealthLevel = 'green' | 'amber' | 'red';

function computeHealth(maxPending: number | null, redelivered5m: number | null): HealthLevel {
  if ((redelivered5m ?? 0) > 0) return 'red';
  if ((maxPending ?? 0) >= 100) return 'red';
  if ((maxPending ?? 0) > 0) return 'amber';
  return 'green';
}

function StreamHealthBadge({ level }: { level: HealthLevel }) {
  const color =
    level === 'green' ? 'bg-green-500' : level === 'amber' ? 'bg-amber-500' : 'bg-red-500';
  const label =
    level === 'green' ? 'Healthy' : level === 'amber' ? 'Pending messages' : 'Unhealthy';
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${color}`}
    />
  );
}

function formatCount(v: number | null): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return Math.round(v).toString();
}

function formatBytes(v: number | null): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  if (v >= 1024 ** 3) return `${(v / 1024 ** 3).toFixed(2)} GB`;
  if (v >= 1024 ** 2) return `${(v / 1024 ** 2).toFixed(2)} MB`;
  if (v >= 1024) return `${(v / 1024).toFixed(2)} KB`;
  return `${Math.round(v)} B`;
}
