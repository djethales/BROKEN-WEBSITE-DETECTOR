jest.mock('@nestjs/swagger', () => ({
  ApiProperty: () => () => undefined,
  ApiPropertyOptional: () => () => undefined,
}));

import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateOrganizationDto } from '../src/api/api.dto';

describe('UpdateOrganizationDto monitoring settings', () => {
  it('accepts settings within their documented limits', async () => {
    const dto = plainToInstance(UpdateOrganizationDto, {
      maxSitesPerCycle: 100,
      checkIntervalMinutes: 10080,
      recheckDelayMinutes: 1440,
      failureThreshold: 10,
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects out-of-range and null settings', async () => {
    const dto = plainToInstance(UpdateOrganizationDto, {
      maxSitesPerCycle: 0,
      checkIntervalMinutes: 10081,
      recheckDelayMinutes: null,
      failureThreshold: 11,
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property).sort()).toEqual([
      'checkIntervalMinutes',
      'failureThreshold',
      'maxSitesPerCycle',
      'recheckDelayMinutes',
    ]);
  });
});
