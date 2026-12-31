import { describe, expect, it } from 'vitest';
import { buildActionAuditCsv, buildStatusAuditCsv, escapeCsvCell } from './audit-log-csv';

describe('audit-log-csv', () => {
  it('escapes quotes, commas, newlines, and neutralizes spreadsheet formulas', () => {
    expect(escapeCsvCell('normal')).toBe('normal');
    expect(escapeCsvCell('a, "b"\nc')).toBe('"a, ""b""\nc"');
    expect(escapeCsvCell('=CMD|calc')).toBe("'=CMD|calc");
    expect(escapeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell('-1+1')).toBe("'-1+1");
    expect(escapeCsvCell('@evil')).toBe("'@evil");
    expect(escapeCsvCell(' =CMD|calc')).toBe("' =CMD|calc");
  });

  it('prefixes UTF-8 BOM and builds action/status CSV rows cleanly', () => {
    const actionCsv = buildActionAuditCsv(
      [
        {
          actionLogId: 'log-1',
          adminUserId: 'admin-1',
          actionType: 'user.status',
          targetType: 'user',
          targetId: 'user-9',
          reason: '=위험, "사유"',
          gameName: '결승전',
          beforeState: null,
          afterState: null,
          createdAt: '2026-12-31T01:00:00.000Z',
        },
      ],
      true,
    );
    expect(actionCsv.startsWith('\uFEFF시각,대상,액션,액션 코드,대상 ID,실행자,경기명,사유\r\n')).toBe(true);
    expect(actionCsv).toContain('"\'=위험, ""사유"""');
    expect(actionCsv).toContain('결승전');

    const statusCsv = buildStatusAuditCsv([
      {
        statusChangeLogId: 'st-1',
        targetType: 'team',
        targetId: 'team-1',
        fromStatus: 'active',
        toStatus: 'suspended',
        actorUserId: 'actor-1',
        adminUserId: 'admin-1',
        reason: '신고 누적',
        createdAt: '2026-12-31T01:00:00.000Z',
      },
    ]);
    expect(statusCsv.startsWith('\uFEFF시각,대상,이전 상태,변경 상태,대상 ID,실행자,사유\r\n')).toBe(true);
    expect(statusCsv).toContain('active,suspended,team-1,admin-1,신고 누적');
  });
});
