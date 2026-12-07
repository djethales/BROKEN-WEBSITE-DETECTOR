import { ForbiddenException, NotFoundException } from '@nestjs/common';

export function tenantSiteWhere(
  organizationId: string,
  siteId: string,
): { id: string; organizationId: string } {
  return { id: siteId, organizationId };
}

export function tenantCheckWhere(
  organizationId: string,
  checkId: string,
): {
  id: string;
  site: { organizationId: string };
} {
  return {
    id: checkId,
    site: { organizationId },
  };
}

export function tenantIncidentWhere(
  organizationId: string,
  incidentId: string,
): {
  id: string;
  site: { organizationId: string };
} {
  return {
    id: incidentId,
    site: { organizationId },
  };
}

export function tenantRuleWhere(
  organizationId: string,
  ruleId: string,
): { id: string; organizationId: string } {
  return { id: ruleId, organizationId };
}

export function assertTenantOwnership(
  actualOrganizationId: string | null | undefined,
  expectedOrganizationId: string,
): void {
  if (!actualOrganizationId) {
    throw new NotFoundException('Ressource introuvable.');
  }
  if (actualOrganizationId !== expectedOrganizationId) {
    throw new ForbiddenException('Cette ressource appartient à une autre organisation.');
  }
}
