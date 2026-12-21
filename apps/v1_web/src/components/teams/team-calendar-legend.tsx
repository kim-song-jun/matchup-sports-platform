import { TEAM_CALENDAR_KINDS, TEAM_CALENDAR_KIND_LABEL, TEAM_CALENDAR_KIND_TONE } from './team-schedule-calendar.model';

export function Legend() {
  return (
    <ul className="tm-team-cal-legend" aria-label="일정 종류 색">
      {TEAM_CALENDAR_KINDS.map((kind) => (
        <li key={kind}>
          <span className={`tm-team-cal-dot tm-team-cal-dot-${TEAM_CALENDAR_KIND_TONE[kind]}`} aria-hidden="true" />
          {TEAM_CALENDAR_KIND_LABEL[kind]}
        </li>
      ))}
    </ul>
  );
}
