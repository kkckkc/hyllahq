import { describe, expect, it } from 'vitest';
import { channelIssuesSearch, issuesFilter } from './channelIssueQueries';

describe('the address of a validation report', () => {
  it('keeps what it can say and drops the rest', () => {
    expect(
      channelIssuesSearch({
        severity: 'blocking',
        issue: 'rejected',
        locale: 'sv-SE',
        attribute: 'brand',
        view: 'records',
        page: 3,
        export: 'run',
        other: 'x'
      })
    ).toEqual({
      severity: 'blocking',
      issue: 'rejected',
      locale: 'sv-SE',
      attribute: 'brand',
      view: 'records',
      page: 3,
      export: 'run'
    });
    expect(channelIssuesSearch({ view: 'issues', attribute: 3 })).toEqual({});
    expect(
      channelIssuesSearch({ severity: 'bad', issue: 'none', locale: 4, page: 1, export: '' })
    ).toEqual({});
    expect(channelIssuesSearch({ page: 1.5 })).toEqual({});
  });

  it('asks for the kind of issue by its code', () => {
    expect(
      issuesFilter({
        issue: 'required',
        attribute: 'brand',
        view: 'records',
        page: 2,
        export: 'run'
      })
    ).toEqual({
      code: 'required',
      attribute_id: 'brand'
    });
  });
});
