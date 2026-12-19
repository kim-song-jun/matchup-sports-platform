/**
 * Kakao alimtalk content attached to a push. It goes out only when the push reached no web subscription and no app
 * device (`AlimtalkService`). Each template is pre-approved by Kakao: the variable names and the text around them
 * must match the registered template exactly (`docs/ops/kakao-alimtalk.md`), or Kakao rejects the message.
 */
export type AlimtalkTemplate = 'day_before' | 'fixture_schedule';

/** The inbox preference that gates the notification; the alimtalk follows the same switch. */
export type AlimtalkPrefField = 'matchEnabled' | 'teamMatchEnabled';

interface AlimtalkFixtureFields {
  readonly prefField: AlimtalkPrefField;
  /** "FC 한강 vs 마포 유나이티드" or a personal match title. */
  readonly match: string;
  /** Already formatted, e.g. "12/20 (일) 19:00". */
  readonly when: string;
  readonly place: string | null;
}

export type AlimtalkRequest =
  | (AlimtalkFixtureFields & { readonly template: 'day_before' })
  | (AlimtalkFixtureFields & { readonly template: 'fixture_schedule'; readonly changed: boolean; readonly competition: string });

const PLACE_UNSET = '미정';

/**
 * Template variables, keyed the way Solapi expects (`#{name}`). `linkPath` fills the 「경기 보기」 button, whose URL is
 * registered as `https://<host>/#{링크}`, so it carries the in-app path without its leading slash.
 */
export function alimtalkVariables(request: AlimtalkRequest, recipientName: string, linkPath: string): Record<string, string> {
  const common = {
    '#{이름}': recipientName,
    '#{경기명}': request.match,
    '#{일시}': request.when,
    '#{장소}': request.place === null || request.place.trim() === '' ? PLACE_UNSET : request.place.trim(),
    '#{링크}': linkPath.replace(/^\/+/, ''),
  };
  if (request.template === 'day_before') return common;
  return { ...common, '#{상태}': request.changed ? '바뀌었어요' : '확정됐어요', '#{대회명}': request.competition };
}
