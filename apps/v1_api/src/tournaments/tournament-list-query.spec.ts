import { Prisma } from '@prisma/client';
import { countTournamentList, listTournamentIds } from './tournament-list-query';

const token = (value: unknown[]) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('listTournamentIds cursor validation', () => {
  const run = (cursor: string) => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    return listTournamentIds({ $queryRaw: queryRaw } as never, {}, { limit: 5, cursor }).then((rows) => ({
      rows,
      queried: queryRaw.mock.calls.length,
    }));
  };

  it.each([
    ['month 99', '9999-99-99 99:99:99'],
    ['Feb 30', '2026-02-30 10:00:00'],
    ['hour 24', '2026-03-01 24:00:00'],
    ['year 0000', '0000-01-01 00:00:00'],
  ])('rejects a well-shaped but non-existent timestamp (%s) without reaching the database', async (_label, sortAt) => {
    expect(await run(token(['v2', 0, sortAt, 'x']))).toEqual({ rows: [], queried: 0 });
  });

  it.each([
    ['plain', '2026-03-01 10:00:00'],
    ['microseconds', '2026-03-01 10:00:00.123456'],
    ['leap day', '2028-02-29 23:59:59'],
  ])('lets a real timestamp (%s) through to the query', async (_label, sortAt) => {
    expect(await run(token(['v2', 1, sortAt, 'x']))).toEqual({ rows: [], queried: 1 });
  });
});

describe('teamId filter (team detail "참가 중인 경기")', () => {
  const build = async (query: Record<string, unknown>) => {
    const statements: Prisma.Sql[] = [];
    const queryRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push(Prisma.sql(strings, ...values));
      return [];
    });
    await listTournamentIds({ $queryRaw: queryRaw } as never, query as never, { limit: 5 });
    const statement = statements[0];
    if (statement === undefined) throw new Error('The actual public list query was not built');
    return statement;
  };

  it('keeps only competitions this team is confirmed in, bound as a value', async () => {
    const teamId = '11111111-1111-4111-8111-111111111111';
    const statement = await build({ teamId });
    expect(statement.text).toMatch(
      /EXISTS \(SELECT 1 FROM v1_tournament_registrations tr WHERE tr\.tournament_id = t\.id AND tr\.team_id = \$\d+ AND tr\.status::text = 'confirmed'\)/,
    );
    expect(statement.values).toContain(teamId);
    // The public surface gates still apply on top of it.
    expect(statement.text).toContain('t.is_public = true');
    expect(statement.text).toContain('t.deleted_at IS NULL');
  });

  it('drops only cancelled competitions — a finished one stays and sorts into the last group', async () => {
    const statement = await build({ teamId: '11111111-1111-4111-8111-111111111111' });
    expect(statement.text).toContain("t.status::text <> 'cancelled'");
    // Neither the completed status nor the date cut-off narrows the list any more.
    expect(statement.text).not.toContain("NOT IN ('completed', 'cancelled')");
    expect(statement.text).not.toMatch(/COALESCE\(t\.scheduled_end_at, t\.scheduled_at\) IS NULL OR/);
    // The group rank still puts a finished row (group 4) after every other group.
    expect(statement.text).toContain("WHEN 'completed' THEN 4");
  });

  it('adds no registration condition without teamId', async () => {
    const statement = await build({});
    expect(statement.text).not.toContain("t.status::text <> 'cancelled'");
    expect(statement.text).not.toContain('tr.team_id');
  });
});

describe('promo filter (home "오늘의 추천", list carousel)', () => {
  const build = async (query: Record<string, unknown>) => {
    const statements: Prisma.Sql[] = [];
    const queryRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push(Prisma.sql(strings, ...values));
      return [];
    });
    await listTournamentIds({ $queryRaw: queryRaw } as never, query as never, { limit: 5 });
    const statement = statements[0];
    if (statement === undefined) throw new Error('The actual public list query was not built');
    return statement.text;
  };

  it.each([
    ['home', 't.promo_home_enabled = true', 't.promo_list_enabled'],
    ['list', 't.promo_list_enabled = true', 't.promo_home_enabled'],
  ])('promo=%s narrows only its own flag on top of the public gates', async (promo, own, other) => {
    const text = await build({ promo, status: 'open' });
    expect(text).toContain(own);
    expect(text).not.toContain(other);
    expect(text).toContain('t.is_public = true');
    expect(text).toContain('t.deleted_at IS NULL');
  });

  it('adds no promo condition without promo', async () => {
    const text = await build({ status: 'open' });
    expect(text).not.toContain('promo_');
  });
});

describe('MD-QA #145 public list capacity SQL binding', () => {
  it('compatible draft filter covers all pre-start league statuses without exposing tournament drafts', async () => {
    const statements: Prisma.Sql[] = [];
    const queryRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push(Prisma.sql(strings, ...values));
      return [];
    });
    await listTournamentIds({ $queryRaw: queryRaw } as never, { kind: 'league', status: 'draft' }, { limit: 5 });
    expect(statements[0].text).toContain("t.kind::text = 'regular_league' AND t.status::text IN ('draft', 'open', 'closed')");
  });

  it('group rank: only an open row is ranked by capacity and a draft is its own preparing group', async () => {
    const statements: Prisma.Sql[] = [];
    const queryRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push(Prisma.sql(strings, ...values));
      return [];
    });
    await listTournamentIds({ $queryRaw: queryRaw } as never, { kind: 'league' }, { limit: 5 });
    const statement = statements[0];
    if (statement === undefined) throw new Error('The actual public list query was not built');
    // Actual generated SQL is the database consumer contract; this does not claim PostgreSQL ordering execution.
    expect(statement.text).toMatch(
      /WHEN 'in_progress' THEN 0\s+WHEN 'open' THEN \(CASE WHEN[\s\S]*t\.max_teams[\s\S]*THEN 3 ELSE 1 END\)\s+WHEN 'draft' THEN 2\s+WHEN 'closed' THEN 3\s+WHEN 'completed' THEN 4\s+ELSE 5 END/,
    );
    expect(statement.values).toEqual(expect.arrayContaining(['confirmed', 'awaiting_payment', 'payment_checking', 'paid']));
  });

  it('binds league maxTeams independently from tournament teamCount and counts every reservation source', async () => {
    // This checks the actual query builder contract; PostgreSQL ordering is covered by the integration spec.
    const statements: Prisma.Sql[] = [];
    const queryRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push(Prisma.sql(strings, ...values));
      return [];
    });
    await listTournamentIds({ $queryRaw: queryRaw } as never, { kind: 'all' }, { limit: 5 });
    const statement = statements[0];
    if (statement === undefined) throw new Error('The actual public list query was not built');
    expect(statement.text).toMatch(/CASE\s+WHEN t\.kind::text = 'regular_league'\s+THEN t\.max_teams\s+ELSE t\.team_count\s+END/);
    expect(statement.text).not.toMatch(/r\.entry_source/);
    expect(statement.values.filter(value => ['confirmed', 'awaiting_payment', 'payment_checking', 'paid'].includes(String(value))))
      .toEqual(expect.arrayContaining(['confirmed', 'awaiting_payment', 'payment_checking', 'paid']));
    expect(statement.values).not.toContain('waitlisted');
    expect(statement.values).not.toContain('cancel_requested');
    expect(statement.text).not.toMatch(/max_players/);
  });
});

describe('single state order and filter', () => {
  const build = async (query: Parameters<typeof listTournamentIds>[1]) => {
    const statements: Prisma.Sql[] = [];
    const queryRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push(Prisma.sql(strings, ...values)); return [];
    });
    await listTournamentIds({ $queryRaw: queryRaw } as never, query, { limit: 5 });
    return statements[0];
  };

  it('orders by group, newest registration first, with rows lacking a date last', async () => {
    const statement = await build({ kind: 'all' });
    expect(statement.text).toContain('ORDER BY f.grp ASC, (f.sort_at IS NULL) ASC, f.sort_at DESC, f.id COLLATE "C" ASC');
    expect(statement.text).toContain("CASE WHEN t.status::text = 'completed' THEN COALESCE(t.scheduled_end_at, t.scheduled_at) ELSE t.created_at END AS sort_at");
  });

  it.each([
    ['ongoing', 0], ['recruiting', 1], ['preparing', 2], ['recruit_closed', 3], ['completed', 4],
  ] as const)('stage %s filters on the same group rank the order uses (%i)', async (stage, rank) => {
    const statement = await build({ kind: 'league', stage });
    expect(statement.text).toContain(') = $');
    expect(statement.values).toContain(rank);
    expect(statement.text).toContain('t.is_public = true');
  });

  it('carries a version tag with [group, sortAt, id] in the cursor and refuses every older shape', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ id: 'a', grp: 1, sort_at: '2026-11-01 09:00:00.123456' }]);
    const rows = await listTournamentIds({ $queryRaw: queryRaw } as never, {}, { limit: 1 });
    expect(JSON.parse(Buffer.from(rows[0].cursor, 'base64url').toString('utf8'))).toEqual(['v2', 1, '2026-11-01 09:00:00.123456', 'a']);
    queryRaw.mockClear();
    // The deploy-time shapes: three parts (before the 2026-11-03 order) and four parts with a sort mode.
    for (const old of [[1, '2026-11-01 09:00:00', 'a'], [1, '2026-11-01 09:00:00', 'a', 'latest'], ['v1', 1, '2026-11-01 09:00:00', 'a']]) {
      expect(await listTournamentIds({ $queryRaw: queryRaw } as never, {}, { limit: 1, cursor: token(old) })).toEqual([]);
    }
    expect(queryRaw).not.toHaveBeenCalled();
  });
});

describe('gender filter spans every kind', () => {
  const build = async (query: Parameters<typeof listTournamentIds>[1]) => {
    const statements: Prisma.Sql[] = [];
    const queryRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push(Prisma.sql(strings, ...values)); return [];
    });
    await listTournamentIds({ $queryRaw: queryRaw } as never, query, { limit: 5 });
    return statements[0];
  };

  // `kind=tournament` is excluded here: its own surface SQL already contains the tournament condition.
  it.each(['league', 'all'] as const)('kind=%s: gender alone does not narrow the list to tournaments', async (kind) => {
    const statement = await build({ kind, genderCategory: 'female' });
    expect(statement.text).toContain('t.gender_category::text = $');
    expect(statement.values).toContain('female');
    // The tournament-only narrowing (`regular_tournament OR kind IS NULL`) comes from format/fee, never from gender.
    expect(statement.text).not.toContain("t.kind::text = 'regular_tournament' OR t.kind IS NULL");
  });

  it.each([{ format: 'knockout' }, { feeMax: 0 }, { feeMin: 1000 }] as const)('format and fee still narrow to tournaments: %j', async (extra) => {
    const statement = await build({ kind: 'all', ...extra } as never);
    expect(statement.text).toContain("t.kind::text = 'regular_tournament' OR t.kind IS NULL");
  });
});

// 활동 지역 우선("내 지역 먼저"): 상태 묶음(grp) 순서는 그대로 두고 묶음 안에서만 내 지역 행이 먼저다.
describe('activity-region preference (preferRegionId)', () => {
  const capture = async (query: Parameters<typeof listTournamentIds>[1], cursor?: string) => {
    const statements: Prisma.Sql[] = [];
    const queryRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push(Prisma.sql(strings, ...values)); return [];
    });
    const rows = await listTournamentIds({ $queryRaw: queryRaw } as never, query, { limit: 5, ...(cursor ? { cursor } : {}) });
    return { statement: statements[0], rows, queried: queryRaw.mock.calls.length };
  };

  it('without a preference the SQL has no preference column and the order is exactly the default one', async () => {
    const { statement } = await capture({ kind: 'all' });
    expect(statement.text).not.toContain('pref');
    expect(statement.text).toContain('ORDER BY f.grp ASC, (f.sort_at IS NULL) ASC, f.sort_at DESC, f.id COLLATE "C" ASC');
  });

  it('an empty preference counts as none', async () => {
    const { statement } = await capture({ kind: 'all', preferRegionId: '' });
    expect(statement.text).not.toContain('pref');
  });

  it('orders by the preference right after the group, so the group order is untouched', async () => {
    const { statement } = await capture({ kind: 'all', preferRegionId: 'region-seoul' });
    expect(statement.text).toContain('ORDER BY f.grp ASC, f.pref ASC, (f.sort_at IS NULL) ASC, f.sort_at DESC, f.id COLLATE "C" ASC');
    expect(statement.text).toContain('SELECT f.id, f.grp, f.pref, f.sort_at::text AS sort_at FROM filtered f');
  });

  it('a province also covers its districts, and a row with no region is never preferred', async () => {
    const { statement } = await capture({ kind: 'all', preferRegionId: 'region-seoul' });
    expect(statement.text).toContain('CASE WHEN t.region_id IS NOT NULL AND (t.region_id = $');
    expect(statement.text).toContain('t.region_id IN (SELECT r.id FROM v1_regions r WHERE r.parent_id = $');
    expect(statement.text).toContain('THEN 0 ELSE 1 END AS pref');
    expect(statement.values.filter((value) => value === 'region-seoul')).toHaveLength(2);
    // The id is bound, never spliced into the SQL text.
    expect(statement.text).not.toContain('region-seoul');
  });

  it('keeps the preference a column of the filter, not a WHERE condition — nothing is filtered out', async () => {
    const { statement } = await capture({ kind: 'all', preferRegionId: 'region-seoul' });
    const where = statement.text.slice(statement.text.indexOf('FROM v1_tournaments t'));
    expect(where).not.toContain('t.region_id');
  });

  it('carries [v3, group, preference, sortAt, id] in the cursor', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ id: 'a', grp: 1, pref: 0, sort_at: '2026-11-01 09:00:00.123456' }]);
    const rows = await listTournamentIds({ $queryRaw: queryRaw } as never, { preferRegionId: 'region-seoul' }, { limit: 1 });
    expect(JSON.parse(Buffer.from(rows[0].cursor, 'base64url').toString('utf8'))).toEqual(['v3', 1, 0, '2026-11-01 09:00:00.123456', 'a']);
  });

  it('resumes with a keyset that compares group, then preference, then the usual key', async () => {
    const { statement, queried } = await capture({ preferRegionId: 'region-seoul' }, token(['v3', 1, 1, '2026-11-01 09:00:00', 'a']));
    expect(queried).toBe(1);
    expect(statement.text).toContain('f.pref > c.pref OR (f.pref = c.pref AND (');
    expect(statement.text).toContain('AS grp, $');
    expect(statement.text).toContain('::int AS pref, $');
    expect(statement.values).toEqual(expect.arrayContaining([1, 1, '2026-11-01 09:00:00', 'a']));
  });

  it('refuses a cursor of the other shape without reaching the database', async () => {
    // A default-order cursor on a preference read, and a preference cursor on a default read: both are a stale tab.
    expect(await capture({ preferRegionId: 'region-seoul' }, token(['v2', 1, '2026-11-01 09:00:00', 'a']))).toMatchObject({ rows: [], queried: 0 });
    expect(await capture({}, token(['v3', 1, 0, '2026-11-01 09:00:00', 'a']))).toMatchObject({ rows: [], queried: 0 });
  });

  it.each([
    ['preference 2', ['v3', 1, 2, '2026-11-01 09:00:00', 'a']],
    ['preference as text', ['v3', 1, '0', '2026-11-01 09:00:00', 'a']],
    ['four parts', ['v3', 1, '2026-11-01 09:00:00', 'a']],
    ['non-existent timestamp', ['v3', 1, 0, '2026-02-30 10:00:00', 'a']],
  ])('rejects a malformed preference cursor (%s)', async (_label, parts) => {
    expect(await capture({ preferRegionId: 'region-seoul' }, token(parts))).toMatchObject({ rows: [], queried: 0 });
  });
});

describe('name search (query)', () => {
  const run = async (query: Record<string, unknown>) => {
    const statements: Prisma.Sql[] = [];
    const queryRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push(Prisma.sql(strings, ...values));
      return [];
    });
    await listTournamentIds({ $queryRaw: queryRaw } as never, query as never, { limit: 5 });
    await countTournamentList({ $queryRaw: queryRaw } as never, query as never);
    const [list, count] = statements;
    if (list === undefined || count === undefined) throw new Error('The actual public list query was not built');
    return { list, count };
  };

  it('looks at names, venue, address and linked region through one bound pattern', async () => {
    const { list, count } = await run({ query: '수원' });
    for (const statement of [list, count]) {
      for (const column of ['t.title', 't.venue', 't.venue_address', 'ls.title', 'r.name', 'rp.name']) {
        expect(statement.text).toContain(`${column} ILIKE`);
      }
      expect(statement.values.filter((value) => value === '%수원%')).toHaveLength(6);
      expect(statement.text).toContain('t.deleted_at IS NULL');
    }
  });

  it('keeps every alternative inside one bracket so the public gates still apply to all of them', async () => {
    const { list } = await run({ query: '수원' });
    expect(list.text.replace(/\s+/g, ' ')).toMatch(/t\.is_public = true AND .+ AND \(t\.title ILIKE .+rp\.name ILIKE \$\d+\)\)\)/);
  });

  it('trims the term and adds no condition for a blank one', async () => {
    expect((await run({ query: '  KUFF  ' })).list.values).toContain('%KUFF%');
    const blank = (await run({ query: '   ' })).list;
    expect(blank.text).not.toContain('ILIKE');
    expect(blank.values.some((value) => typeof value === 'string' && value.startsWith('%'))).toBe(false);
  });

  it.each([
    ['100%', '%100\\%%'],
    ['A_B', '%A\\_B%'],
    ['C\\D', '%C\\\\D%'],
  ])('escapes the LIKE metacharacters in %s so they match literally', async (term, pattern) => {
    expect((await run({ query: term })).list.values).toContain(pattern);
  });

  it('adds no name condition without query', async () => {
    expect((await run({})).list.text).not.toContain('ILIKE');
  });
});
