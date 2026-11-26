import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Store, Plus } from 'lucide-react';
import { Business } from '../types';

interface Props {
    businesses: Business[];
    onSelect: (businessId: string) => void;
}

/** Store picker shown when a list page needs a store but none is selected. */
export function NoStoreSelected({ businesses, onSelect }: Props) {
    const navigate = useNavigate();

    return (
        <div className="max-w-md mx-auto py-12">
            <div className="flex flex-col items-center mb-6">
                <Store className="w-12 h-12 mb-3 text-[#D3D1CB]" />
                <h3 className="text-lg font-medium text-primary">Select a store</h3>
            </div>

            {businesses.length > 0 && (
                <ul className="bg-white rounded-lg border border-border divide-y divide-border mb-4">
                    {businesses.map(b => (
                        <li key={b.id}>
                            <button
                                onClick={() => onSelect(b.id)}
                                className="w-full flex items-center justify-between px-4 py-3 text-left text-sm text-primary hover:bg-[#F7F6F3]"
                            >
                                <span className="truncate font-medium">{b.name}</span>
                                {b.accessRole && (
                                    <span className="text-[10px] uppercase tracking-wider text-[#787774]">{b.accessRole}</span>
                                )}
                            </button>
                        </li>
                    ))}
                </ul>
            )}

            <button
                onClick={() => navigate({ search: '?join=true' })}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg border border-border text-sm font-medium text-primary hover:bg-[#F7F6F3]"
            >
                <Plus className="w-4 h-4" /> Join a store with code
            </button>
        </div>
    );
}
