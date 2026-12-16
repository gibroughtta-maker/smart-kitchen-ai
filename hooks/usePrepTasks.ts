import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { Database, PrepTask } from '../types';
import { toLocalDayKey } from '../utils/dateGroups';

/** How long completed tasks stay visible in the Done section; the DB purges older ones (migration 020). */
export const DONE_HISTORY_DAYS = 7;

export function mapPrepTaskRow(row: Database.PrepTaskRow): PrepTask {
    return {
        id: row.id,
        businessId: row.business_id,
        taskText: row.task_text,
        completed: row.completed,
        taskDate: row.task_date,
        priority: row.priority,
        createdAt: row.created_at,
        assignedTo: row.assigned_to ?? undefined,
        completedAt: row.completed_at ?? undefined,
        completedBy: row.completed_by ?? undefined,
        createdBy: row.created_by ?? undefined,
    };
}

/** Open prep tasks plus recently completed ones for one store. */
export function usePrepTasks(businessId: string | null, userId: string | undefined) {
    const [tasks, setTasks] = useState<PrepTask[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!businessId) {
            setTasks([]);
            return;
        }
        let cancelled = false;
        setLoading(true);
        setError(null);
        const since = new Date(Date.now() - DONE_HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString();
        supabase
            .from('prep_tasks')
            .select('*')
            .eq('business_id', businessId)
            .or(`completed.eq.false,completed_at.gte.${since}`)
            .order('task_date', { ascending: false })
            .order('created_at', { ascending: true })
            .then(({ data, error: loadError }) => {
                if (cancelled) return;
                if (loadError) {
                    console.error('Failed to load prep tasks:', loadError);
                    setError('Could not load prep list');
                } else {
                    setTasks((data ?? []).map(mapPrepTaskRow));
                }
                setLoading(false);
            });
        return () => { cancelled = true; };
    }, [businessId]);

    const addTask = useCallback(async (text: string) => {
        const taskText = text.trim();
        if (!businessId || !userId || !taskText) return;
        const { data, error: insertError } = await supabase
            .from('prep_tasks')
            .insert({
                business_id: businessId,
                task_text: taskText,
                completed: false,
                task_date: toLocalDayKey(new Date()),
                priority: 1,
                created_by: userId,
            })
            .select('*')
            .single();
        if (insertError) {
            console.error('Failed to add prep task:', insertError);
            setError('Could not add task');
            return;
        }
        setTasks(prev => [...prev, mapPrepTaskRow(data)]);
    }, [businessId, userId]);

    /** Mark done (records who + when) or undo. Never deletes. */
    const setTaskDone = useCallback(async (id: string, done: boolean) => {
        if (!businessId || !userId) return;
        const patch = done
            ? { completed: true, completed_at: new Date().toISOString(), completed_by: userId }
            : { completed: false, completed_at: null, completed_by: null };
        const { data, error: updateError } = await supabase
            .from('prep_tasks')
            .update(patch)
            .eq('id', id)
            .eq('business_id', businessId)
            .select('*')
            .single();
        if (updateError) {
            console.error('Failed to update prep task:', updateError);
            setError('Could not update task');
            return;
        }
        const updated = mapPrepTaskRow(data);
        setTasks(prev => prev.map(t => (t.id === id ? updated : t)));
    }, [businessId, userId]);

    const deleteTask = useCallback(async (id: string) => {
        if (!businessId) return;
        const { error: deleteError } = await supabase
            .from('prep_tasks')
            .delete()
            .eq('id', id)
            .eq('business_id', businessId);
        if (deleteError) {
            console.error('Failed to delete prep task:', deleteError);
            setError('Could not delete task');
            return;
        }
        setTasks(prev => prev.filter(t => t.id !== id));
    }, [businessId]);

    return { tasks, loading, error, addTask, setTaskDone, deleteTask };
}
