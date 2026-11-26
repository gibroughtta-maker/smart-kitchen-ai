import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

/**
 * Display names for a store's members (via the get_business_member_names RPC,
 * migration 016). Falls back to "You" / "Staff" if the RPC is unavailable.
 */
export function useMemberNames(businessId: string | null, currentUserId: string | undefined) {
    const [names, setNames] = useState<Map<string, string>>(new Map());

    useEffect(() => {
        if (!businessId) {
            setNames(new Map());
            return;
        }
        let cancelled = false;
        supabase
            .rpc('get_business_member_names', { p_business_id: businessId })
            .then(({ data, error }) => {
                if (cancelled) return;
                if (error) {
                    console.warn('Member names unavailable (is migration 016 applied?):', error.message);
                    return;
                }
                const rows: { user_id: string; display_name: string | null }[] = data ?? [];
                const next = new Map<string, string>();
                for (const r of rows) if (r.display_name) next.set(r.user_id, r.display_name);
                setNames(next);
            });
        return () => { cancelled = true; };
    }, [businessId]);

    const nameOf = useCallback((userId: string | null | undefined): string => {
        if (!userId) return 'Unknown';
        const name = names.get(userId);
        if (name) return userId === currentUserId ? `${name} (you)` : name;
        return userId === currentUserId ? 'You' : 'Staff';
    }, [names, currentUserId]);

    return nameOf;
}
