jest.mock('@nestjs/common', () => {
  class MockHttpException extends Error {}
  return {
    ForbiddenException: MockHttpException,
    NotFoundException: MockHttpException,
  };
});

import { ForbiddenException } from '@nestjs/common';
import {
  assertTenantOwnership,
  tenantCheckWhere,
  tenantIncidentWhere,
  tenantRuleWhere,
  tenantSiteWhere,
} from '../src/tenancy/tenant-resource';

describe('tenant resource boundaries', () => {
  it('builds organization-scoped where clauses', () => {
    expect(tenantSiteWhere('org-a', 'site-a')).toEqual({
      id: 'site-a',
      organizationId: 'org-a',
    });
    expect(tenantCheckWhere('org-a', 'check-a')).toEqual({
      id: 'check-a',
      site: { organizationId: 'org-a' },
    });
    expect(tenantIncidentWhere('org-a', 'incident-a')).toEqual({
      id: 'incident-a',
      site: { organizationId: 'org-a' },
    });
    expect(tenantRuleWhere('org-a', 'rule-a')).toEqual({
      id: 'rule-a',
      organizationId: 'org-a',
    });
  });

  it('accepts only resources owned by the current organization', () => {
    expect(() => assertTenantOwnership('org-a', 'org-a')).not.toThrow();
    expect(() => assertTenantOwnership('org-b', 'org-a')).toThrow(ForbiddenException);
  });

  it('does not reveal that a guessed resource id exists', () => {
    expect(() => assertTenantOwnership(undefined, 'org-a')).toThrow();
  });
});
