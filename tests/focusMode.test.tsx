import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../hooks/useVoiceInput', () => ({
    useVoiceInput: () => ({
        transcript: '', isListening: false, isSupported: false, error: null,
        startListening: vi.fn(), stopListening: vi.fn(), resetTranscript: vi.fn(),
    }),
}));

import { isFocusStore } from '../lib/BusinessContext';
import PrepList from '../components/PrepList';

describe('isFocusStore', () => {
    it.each(['Cloud Cafe', 'cloudcafe', 'CLOUD-CAFE', 'Cloud Café', 'Cloud Cafe Soho'])(
        'keeps %s',
        (name) => expect(isFocusStore(name)).toBe(true)
    );
    it.each(['Test Store', 'Cloud Kitchen', 'Cafe Cloud', ''])('hides %s', (name) =>
        expect(isFocusStore(name)).toBe(false)
    );
});

describe('PrepList add', () => {
    it('adds a trimmed task via the Add button and clears the input', () => {
        const onAddTask = vi.fn();
        render(<PrepList tasks={[]} onAddTask={onAddTask} onToggleTask={vi.fn()} onDeleteTask={vi.fn()} />);
        const input = screen.getByPlaceholderText('Add a prep task');
        const add = screen.getByRole('button', { name: /add/i });

        expect(add).toBeDisabled();
        fireEvent.change(input, { target: { value: '  Slice onions  ' } });
        fireEvent.click(add);

        expect(onAddTask).toHaveBeenCalledWith('  Slice onions  ');
        expect(input).toHaveValue('');
    });
});

describe('PrepList done tracking', () => {
    const base = { businessId: 'b1', priority: 1, createdAt: '2026-11-20T09:00:00Z' };
    const doneAt = new Date(2026, 10, 25, 14, 5).toISOString();
    const tasks = [
        { ...base, id: 't1', taskText: 'Slice onions', completed: false, taskDate: '2026-11-25' },
        { ...base, id: 't2', taskText: 'Make stock', completed: true, taskDate: '2026-11-24', completedAt: doneAt, completedBy: 'u1' },
    ];

    it('shows done tasks with who and when, and toggles instead of deleting', () => {
        const onToggleTask = vi.fn();
        const onDeleteTask = vi.fn();
        render(
            <PrepList
                tasks={tasks}
                onAddTask={vi.fn()}
                onToggleTask={onToggleTask}
                onDeleteTask={onDeleteTask}
                nameOf={id => (id === 'u1' ? 'Amy' : 'Staff')}
            />
        );

        // Done section starts collapsed
        expect(screen.queryByText('Make stock')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /done · 1/i }));
        expect(screen.getByText('✓ Amy · 14:05')).toBeInTheDocument();

        fireEvent.click(screen.getByTitle('Mark as done'));
        expect(onToggleTask).toHaveBeenCalledWith('t1');
        fireEvent.click(screen.getByTitle('Mark as not done'));
        expect(onToggleTask).toHaveBeenCalledWith('t2');
        expect(onDeleteTask).not.toHaveBeenCalled();
    });
});
