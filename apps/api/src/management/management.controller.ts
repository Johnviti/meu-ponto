import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  absenceDaysSchema,
  accessRequestSchema,
  adjustmentListSchema,
  companyInputSchema,
  decisionRequestSchema,
  newAbsenceSchema,
  newAdjustmentSchema,
  newPersonSchema,
  profileInputSchema,
  referenceSchema,
  scheduleInputSchema,
  userStatusSchema,
  uuidSchema,
  voidRequestSchema,
  yearSchema,
} from '@meuponto/shared';
import { z } from 'zod';
import { Auth, AuthGuard } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.service.js';
import { parseBody } from '../common/errors.js';
import { CurrentViewer, ManagementGuard, type Viewer } from './access.js';
import { ManagementService } from './management.service.js';
import { RegistryService } from './registry.service.js';

const done = { ok: true } as const;
const yearBody = z.object({ year: yearSchema });
const statusBody = z.object({ status: userStatusSchema });

/** Quantas solicitações esperam por quem está logado, em cada papel que ele tem. */
@Controller('management/pending')
@UseGuards(AuthGuard)
export class PendingController {
  constructor(@Inject(ManagementService) private readonly service: ManagementService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  pending(@Auth() { userId }: AuthContext) {
    return this.service.pendingCount(userId);
  }
}

/** O que gestor (:scope = team) e RH (:scope = hr) têm em comum. */
@Controller('management/:scope')
@UseGuards(AuthGuard, ManagementGuard)
export class ManagementController {
  constructor(@Inject(ManagementService) private readonly service: ManagementService) {}

  @Get('overview')
  @Header('Cache-Control', 'no-store')
  overview(@CurrentViewer() viewer: Viewer) {
    return this.service.overview(viewer);
  }

  @Get('cards')
  @Header('Cache-Control', 'no-store')
  cards(@CurrentViewer() viewer: Viewer, @Query('reference') reference: unknown) {
    return this.service.cards(viewer, parseBody(referenceSchema, reference));
  }

  @Get('people/:id/card')
  @Header('Cache-Control', 'no-store')
  card(
    @CurrentViewer() viewer: Viewer,
    @Param('id') id: string,
    @Query('reference') reference: unknown,
  ) {
    return this.service.card(
      viewer,
      parseBody(uuidSchema, id),
      parseBody(referenceSchema.optional(), reference) ?? null,
    );
  }

  @Get('adjustments')
  @Header('Cache-Control', 'no-store')
  adjustments(@CurrentViewer() viewer: Viewer, @Query('list') list: unknown) {
    return this.service.adjustments(viewer, parseBody(adjustmentListSchema, list));
  }

  @Post('adjustments/:id/decision')
  @HttpCode(200)
  async decide(@CurrentViewer() viewer: Viewer, @Param('id') id: string, @Body() body: unknown) {
    await this.service.decide(
      viewer,
      parseBody(uuidSchema, id),
      parseBody(decisionRequestSchema, body),
    );
    return done;
  }
}

@Controller('management/hr')
@UseGuards(AuthGuard, ManagementGuard)
export class HrController {
  constructor(@Inject(ManagementService) private readonly service: ManagementService) {}

  @Get('suspicious')
  @Header('Cache-Control', 'no-store')
  suspicious(@CurrentViewer() viewer: Viewer, @Query('reference') reference: unknown) {
    return this.service.suspicious(viewer, parseBody(referenceSchema, reference));
  }

  @Post('entries/:id/void')
  @HttpCode(200)
  async voidEntry(@CurrentViewer() viewer: Viewer, @Param('id') id: string, @Body() body: unknown) {
    const { reason } = parseBody(voidRequestSchema, body);
    await this.service.voidEntry(viewer, parseBody(uuidSchema, id), reason);
    return done;
  }

  @Post('people/:id/adjustments')
  @HttpCode(200)
  async adjust(@CurrentViewer() viewer: Viewer, @Param('id') id: string, @Body() body: unknown) {
    await this.service.adjust(
      viewer,
      parseBody(uuidSchema, id),
      parseBody(newAdjustmentSchema, body),
    );
    return done;
  }

  @Get('staff')
  @Header('Cache-Control', 'no-store')
  staff(@CurrentViewer() viewer: Viewer) {
    return this.service.staff(viewer);
  }

  @Post('staff/:id/access')
  @HttpCode(200)
  async access(@CurrentViewer() viewer: Viewer, @Param('id') id: string, @Body() body: unknown) {
    await this.service.setAccess(
      viewer,
      parseBody(uuidSchema, id),
      parseBody(accessRequestSchema, body),
    );
    return done;
  }
}

/** Cadastro da empresa e das pessoas, feito pelo RH no aplicativo. */
@Controller('management/hr')
@UseGuards(AuthGuard, ManagementGuard)
export class RegistryController {
  constructor(@Inject(RegistryService) private readonly service: RegistryService) {}

  @Get('setup')
  @Header('Cache-Control', 'no-store')
  setup(@CurrentViewer() viewer: Viewer) {
    return this.service.setup(viewer);
  }

  @Get('company')
  @Header('Cache-Control', 'no-store')
  company() {
    return this.service.company();
  }

  @Post('company')
  @HttpCode(200)
  async saveCompany(@CurrentViewer() viewer: Viewer, @Body() body: unknown) {
    await this.service.saveCompany(viewer, parseBody(companyInputSchema, body));
    return done;
  }

  @Post('staff')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  create(@CurrentViewer() viewer: Viewer, @Body() body: unknown) {
    return this.service.createPerson(viewer, parseBody(newPersonSchema, body));
  }

  @Post('staff/:id/profile')
  @HttpCode(200)
  async profile(@CurrentViewer() viewer: Viewer, @Param('id') id: string, @Body() body: unknown) {
    await this.service.updateProfile(
      viewer,
      parseBody(uuidSchema, id),
      parseBody(profileInputSchema, body),
    );
    return done;
  }

  @Post('staff/:id/schedule')
  @HttpCode(200)
  async schedule(@CurrentViewer() viewer: Viewer, @Param('id') id: string, @Body() body: unknown) {
    await this.service.setSchedule(
      viewer,
      parseBody(uuidSchema, id),
      parseBody(scheduleInputSchema, body),
    );
    return done;
  }

  @Post('staff/:id/password')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  password(@CurrentViewer() viewer: Viewer, @Param('id') id: string) {
    return this.service.resetPassword(viewer, parseBody(uuidSchema, id));
  }

  @Post('staff/:id/status')
  @HttpCode(200)
  async status(@CurrentViewer() viewer: Viewer, @Param('id') id: string, @Body() body: unknown) {
    const { status } = parseBody(statusBody, body);
    await this.service.setStatus(viewer, parseBody(uuidSchema, id), status);
    return done;
  }

  @Get('calendar')
  @Header('Cache-Control', 'no-store')
  calendar(@CurrentViewer() viewer: Viewer, @Query('year') year: unknown) {
    return this.service.calendar(viewer, parseBody(yearSchema, year));
  }

  @Post('calendar')
  @HttpCode(200)
  async addAbsence(@CurrentViewer() viewer: Viewer, @Body() body: unknown) {
    await this.service.addAbsence(viewer, parseBody(newAbsenceSchema, body));
    return done;
  }

  @Post('calendar/remove')
  @HttpCode(200)
  async removeAbsence(@CurrentViewer() viewer: Viewer, @Body() body: unknown) {
    await this.service.removeAbsence(viewer, parseBody(absenceDaysSchema, body));
    return done;
  }

  @Post('calendar/national')
  @HttpCode(200)
  async nationalHolidays(@CurrentViewer() viewer: Viewer, @Body() body: unknown) {
    await this.service.addNationalHolidays(viewer, parseBody(yearBody, body).year);
    return done;
  }
}
