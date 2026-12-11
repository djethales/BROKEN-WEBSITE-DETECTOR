export interface DuePage {
  id: string;
  siteId: string;
  organizationId: string;
}

interface ExistingInspectionJob {
  getState(): Promise<string>;
  remove(): Promise<unknown>;
}

interface InspectionQueueAdapter {
  getJob(jobId: string): Promise<ExistingInspectionJob | undefined>;
  add(jobId: string, page: DuePage): Promise<unknown>;
}

export function inspectJobId(siteUrlId: string): string {
  return `inspect-url-${siteUrlId}`;
}

/** Place une inspection par page due, sans doublon avec un job encore actif. */
export async function dispatchDuePages(
  pages: DuePage[],
  queue: InspectionQueueAdapter,
): Promise<{ queued: number; skipped: number }> {
  let queued = 0;
  let skipped = 0;
  for (const page of pages) {
    const jobId = inspectJobId(page.id);
    const existing = await queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state !== 'completed' && state !== 'failed') {
        skipped += 1;
        continue;
      }
      await existing.remove();
    }

    await queue.add(jobId, page);
    queued += 1;
  }
  return { queued, skipped };
}
