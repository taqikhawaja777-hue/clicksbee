import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { getShiftDayString } from '../common/utils/shift-day.util';

/** Render's price for outgoing bandwidth (USD per GB) - shown as an estimate only. */
export const BANDWIDTH_USD_PER_GB = 0.15;

export type BandwidthKey = string;

/** "/api/v1/tracking/idle-snapshots?x=1" -> "http:tracking" (one bucket per feature, no ids). */
export function routeKey(url: string): string {
  const path = (url || '').split('?')[0].replace(/^\/api\/v\d+/, '');
  const first = path.split('/').filter(Boolean)[0] || 'root';
  return `http:${first.replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'other'}`;
}

/** Approximate wire size of a WebSocket payload. */
export function payloadBytes(payload: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(payload ?? null), 'utf8');
  } catch {
    return 0;
  }
}

/**
 * Counts what the backend sends OUT (Render bills outgoing bandwidth):
 * HTTP replies (measured after compression), WebSocket pushes, uploads to
 * the AI, and images written to MongoDB. Kept in memory and added to the
 * BandwidthUsage table every 5 minutes, so it costs almost nothing itself.
 */
@Injectable()
export class BandwidthMeterService implements OnModuleDestroy {
  private readonly logger = new Logger(BandwidthMeterService.name);
  private pending = new Map<string, number>();

  constructor(private readonly prisma: PrismaService) {}

  add(key: BandwidthKey, bytes: number): void {
    if (!Number.isFinite(bytes) || bytes <= 0) return;
    this.pending.set(key, (this.pending.get(key) || 0) + bytes);
  }

  @Interval(5 * 60 * 1000)
  async flush(): Promise<void> {
    if (this.pending.size === 0) return;
    const batch = this.pending;
    this.pending = new Map();
    const date = getShiftDayString();
    try {
      for (const [key, bytes] of batch) {
        await this.prisma.bandwidthUsage.upsert({
          where: { date_key: { date, key } },
          create: { date, key, bytes },
          update: { bytes: { increment: bytes } },
        });
      }
    } catch (err) {
      // Put the numbers back so a database blip doesn't lose them.
      for (const [key, bytes] of batch) this.add(key, bytes);
      this.logger.warn(`Bandwidth meter flush failed: ${(err as Error).message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.flush();
  }

  /** Last `days` days: per-day totals and per-feature totals, in MB, plus an estimated cost. */
  async report(days: number) {
    await this.flush();
    const since = getShiftDayString(new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000));
    const rows = await this.prisma.bandwidthUsage.findMany({ where: { date: { gte: since } }, orderBy: { date: 'asc' } });
    const mb = (b: number) => Math.round((b / (1024 * 1024)) * 10) / 10;
    const byDay = new Map<string, number>();
    const byKey = new Map<string, number>();
    for (const r of rows) {
      byDay.set(r.date, (byDay.get(r.date) || 0) + r.bytes);
      byKey.set(r.key, (byKey.get(r.key) || 0) + r.bytes);
    }
    const total = rows.reduce((sum, r) => sum + r.bytes, 0);
    return {
      days,
      totalMb: mb(total),
      estimatedCostUsd: Math.round((total / (1024 * 1024 * 1024)) * BANDWIDTH_USD_PER_GB * 100) / 100,
      perDay: [...byDay].map(([date, bytes]) => ({ date, mb: mb(bytes) })),
      perFeature: [...byKey].sort((a, b) => b[1] - a[1]).map(([key, bytes]) => ({ key, mb: mb(bytes) })),
    };
  }
}
