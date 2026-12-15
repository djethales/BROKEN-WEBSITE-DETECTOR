export interface DuePage {
  id: string;
  siteId: string;
  organizationId: string;
}

interface ExistingInspectionJob {
  data?: { cycleId?: string };
  getState(): Promise<string>;
  remove(): Promise<unknown>;
}

interface InspectionQueueAdapter {
  getJob(jobId: string): Promise<ExistingInspectionJob | undefined>;
  add(jobId: string, page: DuePage, cycleId?: string): Promise<unknown>;
}

export function inspectJobId(siteUrlId: string): string {
  return `inspect-url-${siteUrlId}`;
}

async function isActive(job: ExistingInspectionJob): Promise<boolean> {
  const state = await job.getState();
  return state !== 'completed' && state !== 'failed';
}

/** Indique si le contrôle d'une page, demandé par ce cycle, est encore attendu. */
export async function isCyclePageQueued(
  queue: Pick<InspectionQueueAdapter, 'getJob'>,
  pageId: string,
  cycleId: string,
): Promise<boolean> {
  const job = await queue.getJob(inspectJobId(pageId));
  return job?.data?.cycleId === cycleId && (await isActive(job));
}

/**
 * Place une inspection par page due, sans doublon avec un job encore actif.
 * `openCycles` reçoit les pages réellement retenues, avant leur mise en file, et
 * renvoie l'identifiant du cycle de chaque organisation suivie.
 */
export async function dispatchDuePages(
  pages: DuePage[],
  queue: InspectionQueueAdapter,
  openCycles?: (pages: DuePage[]) => Promise<Map<string, string>>,
): Promise<{ queued: number; skipped: number }> {
  const ready: DuePage[] = [];
  for (const page of pages) {
    const existing = await queue.getJob(inspectJobId(page.id));
    if (existing) {
      if (await isActive(existing)) {
        continue;
      }
      await existing.remove();
    }
    ready.push(page);
  }

  const cycles = await openCycles?.(ready);
  for (const page of ready) {
    await queue.add(inspectJobId(page.id), page, cycles?.get(page.organizationId));
  }
  return { queued: ready.length, skipped: pages.length - ready.length };
}
