/**
 * Pin and mute belong to one membership of a room. Every write that ends a membership (active → left) or starts a new
 * one (left → active, a fresh approval) spreads this, so a member never inherits the settings of an earlier stay.
 */
export const MEMBERSHIP_SETTINGS_CLEARED = { pinnedAt: null, mutedUntil: null } as const;
