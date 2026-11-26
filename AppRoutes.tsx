import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import App from './App';
import { LoginPage } from './pages/LoginPage';
import { InventoryPage } from './pages/InventoryPage';
import { DashboardPage } from './pages/DashboardPage';
import { PrepListPage } from './pages/PrepListPage';

export const AppRoutes = () => {
    return (
        <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/" element={<App />}>
                <Route index element={<Navigate to="/shopping-list" replace />} />
                <Route path="dashboard" element={<DashboardPage />} />
                <Route path="inventory" element={<InventoryPage />} />
                <Route path="chef" element={<DashboardPage />} />
                <Route path="shopping-list" element={<div />} /> {/* Content rendered by App based on view state */}
                <Route path="prep" element={<PrepListPage />} />
                <Route path="operations" element={<DashboardPage />} />
                <Route path="*" element={<Navigate to="/shopping-list" replace />} />
            </Route>
        </Routes>
    );
};
