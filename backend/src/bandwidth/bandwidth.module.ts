import { Controller, Get, Global, Module, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaModule } from '../prisma/prisma.module';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../common/access/permissions.guard';
import { BandwidthMeterService } from './bandwidth-meter.service';

@ApiTags('Bandwidth')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('org.settings')
@Controller('admin/bandwidth')
export class BandwidthController {
  constructor(private readonly meter: BandwidthMeterService) {}

  @ApiOperation({ summary: 'Outgoing bandwidth per day and feature (Admin/HR) - what Render bills' })
  @Get()
  report(@Query('days') days?: string) {
    const n = Math.min(90, Math.max(1, Math.round(Number(days) || 30)));
    return this.meter.report(n);
  }
}

/** Global so the HTTP middleware, WebSocket gateway and services can all count bytes. */
@Global()
@Module({
  imports: [PrismaModule],
  controllers: [BandwidthController],
  providers: [BandwidthMeterService],
  exports: [BandwidthMeterService],
})
export class BandwidthModule {}
