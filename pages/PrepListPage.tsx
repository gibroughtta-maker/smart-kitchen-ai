import React from 'react';
import PrepList from '../components/PrepList';
import { NoStoreSelected } from '../components/NoStoreSelected';
import { useBusiness } from '../lib/BusinessContext';
import { useAuthContext } from '../lib/AuthContext';
import { usePrepTasks } from '../hooks/usePrepTasks';
import { useMemberNames } from '../hooks/useMemberNames';

export const PrepListPage = () => {
    const { user } = useAuthContext();
    const { currentBusinessId, accessibleBusinesses, setCurrentBusinessId } = useBusiness();
    const { tasks, loading, error, addTask, setTaskDone, deleteTask } = usePrepTasks(currentBusinessId, user?.id);
    const nameOf = useMemberNames(currentBusinessId, user?.id);

    const toggleTask = (id: string) => {
        const task = tasks.find(t => t.id === id);
        if (task) setTaskDone(id, !task.completed);
    };

    if (!currentBusinessId) {
        return <NoStoreSelected businesses={accessibleBusinesses} onSelect={setCurrentBusinessId} />;
    }

    return (
        <div className="animate-in fade-in duration-500 h-[calc(100vh-12rem)] md:h-[calc(100vh-8rem)] flex flex-col gap-2">
            {error && <p className="text-sm text-red-500">{error}</p>}
            {loading ? (
                <p className="text-sm text-secondary p-4">Loading…</p>
            ) : (
                <PrepList
                    tasks={tasks}
                    onAddTask={addTask}
                    onToggleTask={toggleTask}
                    onDeleteTask={deleteTask}
                    nameOf={nameOf}
                />
            )}
        </div>
    );
};
