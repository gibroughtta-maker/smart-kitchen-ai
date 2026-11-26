import React, { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuthContext } from '../lib/AuthContext';

/** Asks signed-in users without a name to add one (names are shown on shopping/prep records). */
export function NamePrompt() {
    const { user } = useAuthContext();
    const [name, setName] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const currentName = user?.user_metadata?.full_name;
    if (!user || (typeof currentName === 'string' && currentName.trim())) return null;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const fullName = name.trim();
        if (!fullName) {
            setError('Please enter your name');
            return;
        }
        setSaving(true);
        setError(null);
        // AuthContext picks up the USER_UPDATED event, which hides this prompt.
        const { error: updateError } = await supabase.auth.updateUser({ data: { full_name: fullName } });
        if (updateError) setError(updateError.message);
        setSaving(false);
    };

    return (
        <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4">
            <form onSubmit={handleSubmit} className="w-full max-w-sm bg-white rounded-xl p-6 shadow-xl space-y-4">
                <h2 className="text-lg font-bold text-[#37352F]">Your name</h2>
                <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    autoFocus
                    className="w-full px-4 py-3 text-base rounded-lg border border-[#E9E9E7] focus:outline-none focus:border-[#37352F]"
                />
                {error && <p className="text-sm text-red-500">{error}</p>}
                <button
                    type="submit"
                    disabled={saving}
                    className="w-full py-3 rounded-lg bg-[#37352F] text-white font-medium disabled:opacity-50"
                >
                    {saving ? 'Saving…' : 'Save'}
                </button>
            </form>
        </div>
    );
}
