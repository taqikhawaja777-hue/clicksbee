import { MonitorService, MAX_ANALYSIS_IMAGE_CHARS } from '../monitor/monitor.service';
import { MonitorGateway } from '../monitor/monitor.gateway';
import { BandwidthMeterService, payloadBytes, routeKey } from './bandwidth-meter.service';

const IMAGE = `data:image/jpeg;base64,${'A'.repeat(1000)}`;

function monitorSetup() {
  const prisma: any = {
    user: { findFirst: jest.fn(async () => ({ id: 'u1', isActive: true, department: { name: 'Sales' } })) },
    screenshot: { create: jest.fn(async () => ({})) },
  };
  const gateway: any = { broadcastEmployeeUpdate: jest.fn() };
  const vision: any = {
    analyzeScreenshot: jest.fn(async () => ({
      summary: 'CRM open',
      taskRelevance: 'Yes',
      activityType: 'Work Activity',
      confidenceScore: 90,
      status: 'ON TRACK',
      activeWindow: 'CRM',
      productivityScore: 80,
      detectedApps: [],
      concerns: [],
    })),
  };
  return { service: new MonitorService(prisma, {} as any, gateway, vision), prisma, gateway, vision };
}

describe('Bandwidth savings', () => {
  it('Live Monitor refuses oversized (old-app) screenshots without calling the AI', async () => {
    const { service, vision, gateway } = monitorSetup();
    const res = await service.analyzeScreenshot({ employeeId: 'u1', imageBase64: 'x'.repeat(MAX_ANALYSIS_IMAGE_CHARS + 1) });
    expect(res.success).toBe(false);
    expect(vision.analyzeScreenshot).not.toHaveBeenCalled();
    expect(gateway.broadcastEmployeeUpdate).not.toHaveBeenCalled();
  });

  it('Live Monitor never echoes the screenshot back and caches the latest summary in memory', async () => {
    const { service, gateway, prisma } = monitorSetup();
    const res = await service.analyzeScreenshot({ employeeId: 'u1', imageBase64: IMAGE });
    expect(res.success).toBe(true);
    expect(res.data).not.toHaveProperty('imageUrl');
    expect(gateway.broadcastEmployeeUpdate.mock.calls[0][1]).not.toHaveProperty('imageUrl');
    expect(prisma.screenshot.create).not.toHaveBeenCalled();
    expect(service.getLatestLiveAnalysis('u1')).toMatchObject({ summary: 'CRM open', analysisAvailable: true });
  });

  it('live results go only to the managers watching that employee, never to every app', () => {
    const toCalls: string[] = [];
    const globalEmits: string[] = [];
    const meter = { add: jest.fn() };
    const gateway = new MonitorGateway({} as any, {} as any, {} as any, meter as any);
    (gateway as any).server = {
      to: (room: string) => ({ emit: () => toCalls.push(room) }),
      emit: (event: string) => globalEmits.push(event),
      sockets: { adapter: { rooms: new Map([['employee:u1', new Set(['a', 'b'])]]) } },
    };
    gateway.broadcastEmployeeUpdate('u1', { summary: 'CRM open', imageUrl: IMAGE });
    expect(globalEmits).toEqual([]);
    expect(new Set(toCalls)).toEqual(new Set(['employee:u1']));
    expect(meter.add).toHaveBeenCalledWith('ws:live-monitor', expect.any(Number));
    // 2 managers x 2 events, and far smaller than the image would have been
    expect(meter.add.mock.calls[0][1]).toBeLessThan(IMAGE.length);
  });

  it('meter: one bucket per feature, adds up and reports MB + estimated cost', async () => {
    expect(routeKey('/api/v1/tracking/idle-snapshots?x=1')).toBe('http:tracking');
    expect(routeKey('/api/v1/monitor/live/abc')).toBe('http:monitor');
    expect(payloadBytes({ a: 'xx' })).toBe(10);

    const rows: any[] = [];
    const prisma: any = {
      bandwidthUsage: {
        upsert: jest.fn(async ({ create, update, where }: any) => {
          const row = rows.find((r) => r.date === where.date_key.date && r.key === where.date_key.key);
          if (row) row.bytes += update.bytes.increment;
          else rows.push({ ...create });
        }),
        findMany: jest.fn(async () => rows),
      },
    };
    const meter = new BandwidthMeterService(prisma);
    meter.add('ai:gemini', 1024 * 1024 * 1024);
    meter.add('ai:gemini', 1024 * 1024 * 1024);
    meter.add('http:tracking', 512 * 1024 * 1024);
    const report = await meter.report(30);
    expect(report.totalMb).toBe(2560);
    expect(report.perFeature[0]).toEqual({ key: 'ai:gemini', mb: 2048 });
    expect(report.estimatedCostUsd).toBeCloseTo(0.38, 2); // 2.5 GB x $0.15
  });
});
