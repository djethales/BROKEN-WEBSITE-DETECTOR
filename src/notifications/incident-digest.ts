import type { IncidentType } from '@prisma/client';
import { INCIDENT_LABELS } from '../common/types';
import type { OutboundMail } from '../mail/mail.module';

export interface DigestPage {
  url: string;
  label: string | null;
  type: IncidentType;
  reason: string | null;
}

export interface DigestSite {
  name: string;
  /** Adresses d'alerte propres au site. */
  alertEmails: string[];
  /** Vrai si cette panne ou ce rétablissement n'a pas encore été annoncé. */
  isNew: boolean;
  pages: DigestPage[];
}

export interface Digest {
  organizationName: string;
  broken: DigestSite[];
  recovered: DigestSite[];
}

const count = (value: number, singular: string, plural: string) =>
  `${value} ${value > 1 ? plural : singular}`;

/** Une valeur venant d'un site ne doit pas pouvoir casser l'arborescence. */
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

function siteTree(site: DigestSite, detail: (page: DigestPage) => string, mark = ''): string {
  const lines = site.pages.map((page, index) => {
    const branch = index === site.pages.length - 1 ? '└─' : '├─';
    const label = page.label ? ` (${oneLine(page.label)})` : '';
    return `${branch} ${page.url}${label}${detail(page)}`;
  });
  return [`${oneLine(site.name)}${mark}`, ...lines].join('\n');
}

function brokenDetail(page: DigestPage): string {
  const reason = page.reason ? ` — ${oneLine(page.reason).slice(0, 200)}` : '';
  return ` : ${INCIDENT_LABELS[page.type]}${reason}`;
}

export function digestMail(to: string[], digest: Digest, incidentsUrl?: string): OutboundMail {
  const { organizationName, broken, recovered } = digest;
  const links = broken.reduce((total, site) => total + site.pages.length, 0);
  const title = broken.length
    ? count(broken.length, 'site en panne', 'sites en panne')
    : count(recovered.length, 'site rétabli', 'sites rétablis');
  const blocks = [
    broken.length
      ? `${count(links, 'lien ne fonctionne pas', 'liens ne fonctionnent pas')} sur ${count(broken.length, 'site', 'sites')}.`
      : 'Plus aucun site en panne.',
  ];
  if (broken.length) {
    blocks.push(
      `SITES EN PANNE (${broken.length})`,
      ...broken.map((site) => siteTree(site, brokenDetail, site.isNew ? ' [nouveau]' : '')),
    );
  }
  if (recovered.length) {
    blocks.push(
      `SITES RÉTABLIS (${recovered.length})`,
      ...recovered.map((site) => siteTree(site, () => ' : fonctionne de nouveau')),
    );
  }
  if (incidentsUrl) {
    blocks.push(`Voir les incidents : ${incidentsUrl}`);
  }
  return {
    to,
    subject: `[Monitor] ${title} — ${oneLine(organizationName)}`,
    text: blocks.join('\n\n'),
  };
}

/**
 * Un courriel complet par groupe de destinataires de l'organisation. Chaque
 * adresse propre à des sites reçoit à part un courriel limité à ces sites : un
 * client ne voit ni les autres sites, ni les autres destinataires.
 */
export function digestMails(
  digest: Digest,
  recipients: { groups: string[][]; disabled: string[] },
  incidentsUrl: string,
): OutboundMail[] {
  const groups = recipients.groups.filter((group) => group.length > 0);
  const mails = groups.map((group) => digestMail(group, digest, incidentsUrl));
  const known = new Set([...groups.flat(), ...recipients.disabled].map((e) => e.toLowerCase()));
  const siteEmails = new Set(
    [...digest.broken, ...digest.recovered]
      .flatMap((site) => site.alertEmails)
      .map((email) => email.trim().toLowerCase())
      .filter((email) => email && !known.has(email)),
  );
  for (const email of siteEmails) {
    const own = (site: DigestSite) =>
      site.alertEmails.some((item) => item.trim().toLowerCase() === email);
    const part = {
      ...digest,
      broken: digest.broken.filter(own),
      recovered: digest.recovered.filter(own),
    };
    if ([...part.broken, ...part.recovered].some((site) => site.isNew)) {
      mails.push(digestMail([email], part));
    }
  }
  return mails;
}
