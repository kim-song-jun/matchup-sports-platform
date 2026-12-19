export type InsertedNotification = {
  recipientUserId: string;
  targetType: string;
  targetId: string;
  title: string;
  body: string;
  deepLink: string | null;
  businessKey: string;
};

/**
 * Stand-in for `v1Notification.createManyAndReturn({ skipDuplicates: true })`. Rows whose businessKey is in `stored` are
 * skipped, the rest are stored and returned with the id `nid:<businessKey>` — which is what the database hands the transaction that wins the unique index.
 * The set is shared with the caller, so a spec can seed existing keys and watch the keys written.
 */
export function notificationInserts(stored: Set<string> = new Set()) {
  return jest.fn(async ({ data }: { data: InsertedNotification[] }) => {
    const created: Array<InsertedNotification & { id: string }> = [];
    for (const row of data) {
      if (stored.has(row.businessKey)) continue;
      stored.add(row.businessKey);
      created.push({ id: `nid:${row.businessKey}`, ...row });
    }
    return created;
  });
}
