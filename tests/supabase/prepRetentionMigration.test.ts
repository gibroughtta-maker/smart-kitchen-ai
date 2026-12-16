import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DONE_HISTORY_DAYS } from '../../hooks/usePrepTasks';

describe('prep tasks retention migration', () => {
  const sql = readFileSync(join(process.cwd(), 'supabase/migrations/020_prep_tasks_retention.sql'), 'utf8');

  it('purges only done tasks older than the visible window, daily', () => {
    expect(sql).toContain('WHERE completed = true');
    expect(sql).toContain(`interval '${DONE_HISTORY_DAYS} days'`);
    expect(sql).toContain("cron.schedule('purge-old-prep-tasks', '0 3 * * *'");
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.purge_old_prep_tasks() FROM PUBLIC, anon, authenticated');
  });

  it('keeps the UI window at 7 days', () => {
    expect(DONE_HISTORY_DAYS).toBe(7);
  });
});
