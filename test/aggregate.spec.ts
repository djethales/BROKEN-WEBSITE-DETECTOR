import { aggregateSiteState, planIncident } from '../src/orchestrator/aggregate';
import type { TransitionResult } from '../src/orchestrator/transition';

function result(patch: Partial<TransitionResult>): TransitionResult {
  return {
    currentState: 'HEALTHY',
    consecutiveFailures: 0,
    nextCheckAt: new Date(),
    stateChanged: false,
    openIncident: false,
    resolveIncident: false,
    updateOpenIncident: false,
    incidentType: null,
    ...patch,
  };
}

describe('aggregateSiteState', () => {
  it('returns the worst page state with its reason', () => {
    expect(
      aggregateSiteState([
        { currentState: 'HEALTHY', stateReason: null },
        { currentState: 'BROKEN', stateReason: 'HTTP 500' },
        { currentState: 'DOUBTFUL', stateReason: 'doute' },
      ]),
    ).toEqual({ state: 'BROKEN', reason: 'HTTP 500' });
  });

  it('ignores pages not yet checked when other pages are known', () => {
    expect(
      aggregateSiteState([
        { currentState: 'HEALTHY', stateReason: null },
        { currentState: 'UNKNOWN', stateReason: null },
      ]).state,
    ).toBe('HEALTHY');
    expect(aggregateSiteState([{ currentState: 'UNKNOWN', stateReason: null }]).state).toBe('UNKNOWN');
  });

  it('is UNKNOWN without active page', () => {
    expect(aggregateSiteState([]).state).toBe('UNKNOWN');
  });
});

describe('planIncident', () => {
  const base = { siteHasOpenIncident: false, pageHasOpenEntry: false, otherOpenPages: 0 };

  it('creates the site incident for the first broken page', () => {
    expect(planIncident({ ...base, result: result({ openIncident: true }) })).toEqual({
      page: 'open',
      incident: 'create',
    });
  });

  it('adds a second broken page to the open incident without creating one', () => {
    expect(
      planIncident({
        ...base,
        siteHasOpenIncident: true,
        otherOpenPages: 1,
        result: result({ openIncident: true }),
      }),
    ).toEqual({ page: 'open', incident: 'none' });
  });

  it('keeps the incident open while another page is still broken', () => {
    expect(
      planIncident({
        siteHasOpenIncident: true,
        pageHasOpenEntry: true,
        otherOpenPages: 1,
        result: result({ resolveIncident: true }),
      }),
    ).toEqual({ page: 'resolve', incident: 'none' });
  });

  it('resolves the incident with the last broken page', () => {
    expect(
      planIncident({
        siteHasOpenIncident: true,
        pageHasOpenEntry: true,
        otherOpenPages: 0,
        result: result({ resolveIncident: true }),
      }),
    ).toEqual({ page: 'resolve', incident: 'resolve' });
  });

  it('closes an incident left without any touched page', () => {
    expect(
      planIncident({ ...base, siteHasOpenIncident: true, result: result({}) }),
    ).toEqual({ page: 'none', incident: 'resolve' });
  });

  it('does nothing for a healthy page of a healthy site', () => {
    expect(planIncident({ ...base, result: result({}) })).toEqual({
      page: 'none',
      incident: 'none',
    });
  });
});
