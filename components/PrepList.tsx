import React, { useState, useEffect } from 'react';
import { PrepTask, User } from '../types';
import { Square, CheckSquare, Plus, Trash2, Mic, MicOff, ChevronRight, ChevronDown } from 'lucide-react';
import { useVoiceInput } from '../hooks/useVoiceInput';
import { groupByDay, timeOf } from '../utils/dateGroups';

interface Props {
  tasks: PrepTask[];
  onAddTask: (text: string) => void;
  onToggleTask: (id: string) => void;
  onDeleteTask: (id: string) => void;
  currentUser?: User;
  /** Resolves a user id to a display name for "done by" stamps. */
  nameOf?: (userId?: string) => string;
}

const PrepList: React.FC<Props> = ({ tasks, onAddTask, onToggleTask, onDeleteTask, nameOf }) => {
  const [newTask, setNewTask] = useState('');
  const [showDone, setShowDone] = useState(false);

  // 语音输入 Hook
  const {
    transcript,
    isListening,
    isSupported,
    error: voiceError,
    startListening,
    stopListening,
    resetTranscript,
  } = useVoiceInput({
    lang: 'zh-CN', // 支持中文
    continuous: false,
    interimResults: true,
  });

  // 当语音识别有结果时，自动填充到输入框
  useEffect(() => {
    if (transcript) {
      setNewTask(transcript);
    }
  }, [transcript]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (newTask.trim()) {
      onAddTask(newTask);
      setNewTask('');
      resetTranscript(); // 重置语音识别结果
    }
  };

  // 处理麦克风按钮点击
  const handleVoiceInput = () => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  };

  // Open tasks grouped by the day they were added; done tasks by the day they were done.
  const todoGroups = groupByDay<PrepTask>(tasks.filter(t => !t.completed), t => t.taskDate);
  const doneGroups = groupByDay<PrepTask>(tasks.filter(t => t.completed), t => t.completedAt);
  const doneCount = tasks.length - tasks.filter(t => !t.completed).length;

  const renderTask = (task: PrepTask) => (
    <li key={task.id} className="group flex items-center justify-between p-2 hover:bg-[#F7F6F3] rounded transition-colors">
      <div className="flex items-center space-x-3 min-w-0">
        <button
          onClick={() => onToggleTask(task.id)}
          className={`flex-shrink-0 p-1 -m-1 transition-colors ${task.completed ? 'text-[#27ae60]' : 'text-[#9B9A97] hover:text-[#27ae60]'}`}
          title={task.completed ? 'Mark as not done' : 'Mark as done'}
        >
          {task.completed ? <CheckSquare className="w-5 h-5" /> : <Square className="w-5 h-5" />}
        </button>
        <div className="min-w-0">
          <p className={`text-sm truncate ${task.completed ? 'line-through text-[#9B9A97]' : 'text-[#37352F]'}`}>{task.taskText}</p>
          {task.completed && task.completedAt && (
            <p className="text-[11px] text-[#787774]">
              ✓ {nameOf ? nameOf(task.completedBy) : 'Done'} · {timeOf(task.completedAt)}
            </p>
          )}
        </div>
      </div>
      <button
        onClick={() => onDeleteTask(task.id)}
        className="md:opacity-0 md:group-hover:opacity-100 p-2 md:p-1 text-[#9B9A97] md:text-[#D3D1CB] hover:text-red-500 rounded transition-all"
        title="Delete"
      >
        <Trash2 className="w-3 h-3" />
      </button>
    </li>
  );

  return (
    <div className="bg-white rounded-lg border border-[#E9E9E7] h-full flex flex-col">
      <div className="p-4 border-b border-[#E9E9E7] flex justify-between items-center">
        <h3 className="font-medium text-[#37352F]">Prep List</h3>
        <span className="text-xs text-[#787774] bg-[#F7F6F3] px-1.5 py-0.5 rounded">
          {tasks.filter(t => !t.completed).length} left
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {tasks.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-[#D3D1CB] p-6">
            <p className="text-xs">No tasks yet.</p>
          </div>
        ) : (
          <>
            {todoGroups.map(group => (
              <section key={`todo-${group.key}`} className="mb-3">
                <h4 className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#787774]">{group.label}</h4>
                <ul className="space-y-0.5">{group.items.map(renderTask)}</ul>
              </section>
            ))}
            {doneGroups.length > 0 && (
              <div className={todoGroups.length > 0 ? 'mt-2 pt-2 border-t border-[#E9E9E7]' : ''}>
                <button
                  onClick={() => setShowDone(v => !v)}
                  aria-expanded={showDone}
                  className="w-full flex items-center gap-1 px-2 py-2 text-xs font-semibold text-[#37352F] hover:bg-[#F7F6F3] rounded"
                >
                  {showDone ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  Done <span className="font-normal text-[#787774]">· {doneCount}</span>
                </button>
                {showDone && doneGroups.map(group => (
                  <section key={`done-${group.key}`} className="mb-3">
                    <h4 className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#787774]">{group.label}</h4>
                    <ul className="space-y-0.5">{group.items.map(renderTask)}</ul>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      <form onSubmit={handleAdd} className="p-3 border-t border-[#E9E9E7]">
        <div className="flex items-center space-x-2">
          <input
            type="text"
            value={newTask}
            onChange={(e) => setNewTask(e.target.value)}
            placeholder={isListening ? "正在聆听..." : "Add a prep task"}
            enterKeyHint="done"
            className="flex-1 min-w-0 text-base md:text-sm px-3 py-2 rounded-lg border border-[#E9E9E7] bg-white focus:outline-none focus:border-[#37352F] placeholder-[#9B9A97] text-[#37352F]"
          />
          {/* 语音输入按钮 */}
          {isSupported && (
            <button
              type="button"
              onClick={handleVoiceInput}
              className={`p-1.5 rounded transition-all ${isListening
                  ? 'bg-red-500 text-white animate-pulse'
                  : 'text-[#D3D1CB] hover:text-[#787774] hover:bg-[#F7F6F3]'
                }`}
              title={isListening ? '点击停止录音' : '点击开始语音输入'}
            >
              {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
          )}
          <button
            type="submit"
            disabled={!newTask.trim()}
            className="flex items-center gap-1 px-3 py-2 rounded-lg bg-[#37352F] text-white text-sm font-medium disabled:opacity-40"
          >
            <Plus className="w-4 h-4" /> Add
          </button>
        </div>
        {/* 语音识别错误提示 */}
        {voiceError && (
          <div className="mt-2 text-xs text-red-500">
            {voiceError}
          </div>
        )}
      </form>
    </div>
  );
};

export default PrepList;
