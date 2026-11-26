import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { JoinStoreModal } from './modals/JoinStoreModal';
import { useBusiness } from '../lib/BusinessContext';
import { useAuthContext } from '../lib/AuthContext';

/** Opens the join-store modal on any page when the URL has `?join=true`. */
export function JoinStoreFlow() {
    const location = useLocation();
    const navigate = useNavigate();
    const { user } = useAuthContext();
    const { joinBusinessByCode } = useBusiness();
    const [code, setCode] = useState('');
    const [alias, setAlias] = useState('');

    const isOpen = new URLSearchParams(location.search).get('join') === 'true';
    const close = () => navigate(location.pathname, { replace: true });

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!user) return;
        const result = await joinBusinessByCode(code, user);
        if (result.success) {
            setCode('');
            setAlias('');
            close();
            alert('Request sent. Wait for the store manager to approve.');
        } else {
            alert(result.error || 'Failed to join store');
        }
    };

    return (
        <JoinStoreModal
            isOpen={isOpen}
            onClose={close}
            joinStoreCode={code}
            setJoinStoreCode={setCode}
            joinStoreNameAlias={alias}
            setJoinStoreNameAlias={setAlias}
            onSubmit={handleSubmit}
        />
    );
}
