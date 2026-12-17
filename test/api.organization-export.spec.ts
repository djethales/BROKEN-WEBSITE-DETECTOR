jest.mock('@nestjs/common', () => {
  const methodDecorator = () => (_target: object, _key: string, descriptor: PropertyDescriptor) => descriptor;
  const parameterDecorator = (_target: object, _key: string, _index: number) => undefined;
  const parameterDecoratorFactory = () => parameterDecorator;
  return {
    Body: parameterDecoratorFactory,
    Controller: () => (target: object) => target,
    Delete: methodDecorator,
    Get: methodDecorator,
    Headers: parameterDecoratorFactory,
    HttpCode: methodDecorator,
    Param: parameterDecoratorFactory,
    Patch: methodDecorator,
    Post: methodDecorator,
    Query: parameterDecoratorFactory,
    SetMetadata: (key: string, value: unknown) =>
      (_target: object, _propertyKey: string, descriptor: PropertyDescriptor) => {
        Reflect.defineMetadata(key, value, descriptor.value);
        return descriptor;
      },
    StreamableFile: class {},
    createParamDecorator: () => parameterDecoratorFactory,
  };
});
jest.mock('@nestjs/swagger', () => ({
  ApiOperation: () => (_target: object, _key: string, descriptor: PropertyDescriptor) => descriptor,
  ApiProduces: () => (_target: object, _key: string, descriptor: PropertyDescriptor) => descriptor,
  ApiCookieAuth: () => () => undefined,
  ApiTags: () => () => undefined,
  ApiTooManyRequestsResponse: () => () => undefined,
}));
jest.mock('../src/api/api.dto', () => new Proxy({}, { get: () => class {} }));
jest.mock('../src/api/api.service', () => ({ ApiService: class {} }));

import 'reflect-metadata';
import { MembershipRole } from '@prisma/client';
import { ApiController } from '../src/api/api.controller';
import { REQUIRED_ROLES_KEY } from '../src/auth/roles.decorator';

describe('organization history CSV route', () => {
  it('is restricted to organization owners and administrators', () => {
    const handler = ApiController.prototype.exportOrganizationNotificationsCsv;

    expect(Reflect.getMetadata(REQUIRED_ROLES_KEY, handler)).toEqual([
      MembershipRole.OWNER,
      MembershipRole.ADMIN,
    ]);
  });
});
