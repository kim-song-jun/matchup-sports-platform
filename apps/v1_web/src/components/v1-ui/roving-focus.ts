import type { KeyboardEvent } from 'react';

/**
 * Keyboard contract of ARIA `tablist` / `radiogroup`: one tab stop for the whole group, arrow keys and Home/End
 * move between its items. Items keep their own markup; the group puts `onKeyDown` on its container and
 * `tabIndex` from `rovingTabIndexes` on its items.
 */
type RovingRole = 'tab' | 'radio';

// APG: tabs move with Left/Right only (a tablist is horizontal; Up/Down stay with the page), radios with all four arrows.
const MOVE_KEYS: Record<RovingRole, ReadonlySet<string>> = {
  tab: new Set(['ArrowRight', 'ArrowLeft', 'Home', 'End']),
  radio: new Set(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End']),
};

function enabledItems(group: HTMLElement, role: RovingRole): HTMLElement[] {
  return Array.from(group.querySelectorAll<HTMLElement>(`[role="${role}"]`)).filter(
    (item) =>
      !item.hasAttribute('disabled')
      && item.getAttribute('aria-disabled') !== 'true'
      // A group nested inside an item of another group keeps its own arrow keys.
      && item.closest('[role="tablist"], [role="radiogroup"]') === group,
  );
}

/** Moves focus for an arrow/Home/End keydown and returns where it landed; null when the key is not ours. */
function moveRovingFocus(event: KeyboardEvent<HTMLElement>, role: RovingRole): HTMLElement | null {
  if (!MOVE_KEYS[role].has(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  const items = enabledItems(event.currentTarget, role);
  const from = items.indexOf(event.target as HTMLElement);
  if (from < 0) return null;
  const last = items.length - 1;
  const to =
    event.key === 'Home' ? 0
    : event.key === 'End' ? last
    : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (from === last ? 0 : from + 1)
    : from === 0 ? last : from - 1;
  event.preventDefault();
  items[to].focus();
  return items[to];
}

/** radiogroup: arrow keys check the item they land on, as native radios do (the item's own click handler runs). */
export function onRadioGroupKeyDown(event: KeyboardEvent<HTMLElement>) {
  moveRovingFocus(event, 'radio')?.click();
}

/** radiogroup whose choice commits at once (a sheet closes on it): arrow keys only move focus, Enter or Space chooses. */
export function onRadioFocusKeyDown(event: KeyboardEvent<HTMLElement>) {
  moveRovingFocus(event, 'radio');
}

/**
 * tablist: Left/Right/Home/End move to the tab and open it. A link tab only gets focus — opening it on every arrow
 * press would navigate away — and Enter or Space opens it.
 */
export function onTabListKeyDown(event: KeyboardEvent<HTMLElement>) {
  const target = event.target;
  if (event.key === ' ' && target instanceof HTMLAnchorElement && target.getAttribute('role') === 'tab') {
    event.preventDefault();
    target.click();
    return;
  }
  const next = moveRovingFocus(event, 'tab');
  if (next && !(next instanceof HTMLAnchorElement)) next.click();
}

/** tabIndex per item: the selected enabled item is the group's tab stop, or the first enabled one when none is selected. */
export function rovingTabIndexes(items: ReadonlyArray<{ selected: boolean; disabled?: boolean }>): Array<0 | -1> {
  const stop = items.findIndex((item) => item.selected && !item.disabled);
  const tabStop = stop >= 0 ? stop : items.findIndex((item) => !item.disabled);
  return items.map((_, index) => (index === tabStop ? 0 : -1));
}
