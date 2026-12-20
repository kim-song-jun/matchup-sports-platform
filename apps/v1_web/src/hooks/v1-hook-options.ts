export type ListFilters = Record<string, string | number | boolean | null | undefined>;

export type QueryOptions = { enabled?: boolean };

export type SeedOptions<T> = {
  /** Server-rendered response shown until this query has its own data. */
  seed?: T;
  /** API response time of `seed` (epoch ms). Set it only when `seed` answers exactly this query — see `useServerSeed`. */
  seedFetchedAt?: number;
};
