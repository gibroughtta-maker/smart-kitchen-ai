import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Navigate, useLocation, useNavigate, Outlet } from 'react-router-dom';

import {
  ViewState,
} from './types';

// import InventoryCard from './components/InventoryCard'; // Moved to InventoryView.tsx
// ChefView migrated to DashboardPage
// import RestaurantDashboard from './components/RestaurantDashboard'; // Migrated to DashboardPage
// StoreModal is removed from render so import is already removed above. 

import MobileNav from './components/MobileNav';
import PrivacyPolicyPage from './components/PrivacyPolicyPage';
import { ShoppingListView, ShoppingListSummary } from './features/shopping-list';
// ✅ 注意：StaffCalendar 应该在 RestaurantDashboard 内部使用，不在这里导入
import { useInventoryContext } from './lib/InventoryContext';
import { useBusiness } from './lib/BusinessContext';
import { useAuthContext } from './lib/AuthContext'; // Added

import { sanitizeStorage } from './utils/storageUtils';
// Modals migrated to DashboardPage
// Dashboard components migrated to DashboardPage
import { DesktopSidebar } from './components/layout/DesktopSidebar';
import { MobileHeader } from './components/layout/MobileHeader';
import { SubscriptionView } from './components/SubscriptionView';
import { NoStoreSelected } from './components/NoStoreSelected';
import { JoinStoreFlow } from './components/JoinStoreFlow';
import { NamePrompt } from './components/NamePrompt';
import { useBusinessHandlers } from './hooks/useBusinessHandlers';
import { useManagerBusinessAutoRecovery } from './hooks/useManagerBusinessAutoRecovery';


export default function App() {
  // --- Global State ---
  const { user, loading: authLoading } = useAuthContext();
  const {
    activeBusiness,
    accessibleBusinesses,
    currentBusinessId,
    setCurrentBusinessId,
    staffMemberships
  } = useBusiness();

  const [view, setView] = useState<ViewState>(ViewState.SHOPPING);

  // ✅ Manager Business Auto-Recovery (防止Email确认中断创建流程)
  const { isRecovering, recoveryError, recoveredBusinessId } = useManagerBusinessAutoRecovery(user);

  // ✅ 使用导入的 sanitizeStorage 函數清理舊緩存
  useEffect(() => {
    sanitizeStorage();
  }, []);

  // ✅ 使用 InventoryContext 管理庫存狀態
  const inventoryCtx = useInventoryContext();

  // Data State（其他狀態保持本地管理）
  // Legacy states removed: staff, shifts, menu, prepTasks - all migrated to DashboardPage

  // UI State
  const [isBusinessDropdownOpen, setIsBusinessDropdownOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // ✅ P1 優化：使用 useRef 避免 popstate 監聽器頻繁重新註冊
  const modalStatesRef = useRef({
    isBusinessDropdownOpen
  });

  // 更新 ref（不觸發重新渲染）
  useEffect(() => {
    modalStatesRef.current = {
      isBusinessDropdownOpen
    };
  });

  // 監聽器只註冊一次
  useEffect(() => {
    const handlePopState = () => {
      const states = modalStatesRef.current;
      if (states.isBusinessDropdownOpen) { setIsBusinessDropdownOpen(false); return; }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []); // 空依賴 - 只註冊一次

  const location = useLocation();
  const navigate = useNavigate();

  // Sync URL to View
  useEffect(() => {
    const path = location.pathname;
    if (path === '/prep') {
      if (view !== ViewState.PREP) setView(ViewState.PREP);
    } else if (path === '/shopping-list') {
      if (view !== ViewState.SHOPPING) setView(ViewState.SHOPPING);
    } else if (path === '/inventory') {
      if (view !== ViewState.INVENTORY) setView(ViewState.INVENTORY);
    } else if (path === '/chef') {
      if (view !== ViewState.CHEF) setView(ViewState.CHEF);
    } else if (path === '/operations') {
      if (view !== ViewState.RESTAURANT) setView(ViewState.RESTAURANT);
    } else if (path === '/dashboard') {
      if (view !== ViewState.DASHBOARD) setView(ViewState.DASHBOARD);
    }
  }, [location.pathname]);

  // Sync View to URL (navigate when view changes)
  useEffect(() => {
    if (!user) return; // unauthenticated: let the /login redirect win
    const currentPath = location.pathname;
    if (view === ViewState.PREP && currentPath !== '/prep') {
      navigate('/prep', { replace: true });
    } else if (view === ViewState.SHOPPING && currentPath !== '/shopping-list') {
      navigate('/shopping-list', { replace: true });
    } else if (view === ViewState.INVENTORY && currentPath !== '/inventory') {
      navigate('/inventory', { replace: true });
    } else if (view === ViewState.CHEF && currentPath !== '/chef') {
      navigate('/chef', { replace: true });
    } else if (view === ViewState.RESTAURANT && currentPath !== '/operations') {
      navigate('/operations', { replace: true });
    } else if (view === ViewState.DASHBOARD && currentPath !== '/dashboard') {
      navigate('/dashboard', { replace: true });
    }
  }, [user, view, navigate, location.pathname]);

  // --- Derived State ---
  // Replaced by BusinessContext

  // ✅ Phase D: 使用 useBusinessHandlers hook 集中管理業務邏輯
  const {
    handleLogout,
    handleSwitchBusiness,
  } = useBusinessHandlers({
    setView,
    setIsBusinessDropdownOpen,
  });

  // 🔄 Transform Supabase User to App User (types.ts User)
  const appUser = useMemo(() => {
    if (!user) return null;
    const role = activeBusiness?.accessRole
      || (accessibleBusinesses.some(business => business.accessRole === 'Manager') ? 'Manager' : 'Staff');
    return {
      id: user.id,
      name: user.user_metadata?.full_name || user.email || 'User',
      email: user.email || '',
      role,
      ownedBusinessIds: [],
      workingBusinessId: currentBusinessId || undefined,
    };
  }, [user, currentBusinessId, activeBusiness?.accessRole, accessibleBusinesses]);

  // ✅ 使用 Context 加載庫存
  const loadInventory = async (bizId: string) => {
    await inventoryCtx.loadInventory(bizId);
  };

  // 当前店铺变化 -> 自动拉库存
  useEffect(() => {
    if (!user) return;
    if (!currentBusinessId) return;
    loadInventory(currentBusinessId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, currentBusinessId]);


  // --- Render Login if not authenticated ---
  // Wait for the stored session to be restored before deciding the user is signed out
  if (authLoading) {
    return <div className="min-h-screen bg-white dark:bg-gray-900" />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return (
    <div className="min-h-screen bg-background dark:bg-gray-900 text-primary dark:text-white font-sans flex flex-col md:flex-row">
      {/* Sidebar (Desktop) */}
      <DesktopSidebar
        user={appUser!}
        view={view}
        setView={setView}
        activeBusiness={activeBusiness}
        accessibleBusinesses={accessibleBusinesses}
        currentBusinessId={currentBusinessId}
        isBusinessDropdownOpen={isBusinessDropdownOpen}
        setIsBusinessDropdownOpen={setIsBusinessDropdownOpen}
        staffMemberships={staffMemberships}
        onSwitchBusiness={handleSwitchBusiness}
        // Removed onOpenJoinStore
        onLogout={handleLogout}
        mobileOpen={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
      />
      {/* Main Content */}
      <main className="flex-1 md:ml-72 pb-20 md:pb-12 bg-gray-50 dark:bg-gray-900 md:bg-white md:dark:bg-gray-900 min-h-screen md:rounded-tl-2xl md:border-l md:border-border dark:border-gray-700 overflow-hidden relative">
        {/* Mobile Header */}
        <MobileHeader
          user={appUser!}
          activeBusiness={activeBusiness}
          accessibleBusinesses={accessibleBusinesses}
          currentBusinessId={currentBusinessId}
          isBusinessDropdownOpen={isBusinessDropdownOpen}
          setIsBusinessDropdownOpen={setIsBusinessDropdownOpen}
          staffMemberships={staffMemberships}
          onSwitchBusiness={handleSwitchBusiness}
          // Removed onOpenJoinStore
          onLogout={handleLogout}
          onOpenMenu={() => setIsMobileMenuOpen(true)}
        />

        <div className="p-4 md:p-16 max-w-6xl mx-auto min-h-screen bg-white dark:bg-gray-900">
          {/* Routed views: dashboard, inventory, chef, operations, prep */}
          {[ViewState.DASHBOARD, ViewState.INVENTORY, ViewState.CHEF, ViewState.RESTAURANT, ViewState.PREP].includes(view) && <Outlet context={{}} />}

          {/* SHOPPING LIST VIEW */}
          {view === ViewState.SHOPPING && (
            <div className="animate-in fade-in duration-500 h-full">
              {currentBusinessId ? (
                // Single Store View (Staff or Manager selected store)
                <ShoppingListView businessId={currentBusinessId} />
              ) : appUser?.role === 'Manager' ? (
                // Master Dashboard Summary
                <ShoppingListSummary onSelectBusiness={setCurrentBusinessId} />
              ) : (
                <NoStoreSelected businesses={accessibleBusinesses} onSelect={setCurrentBusinessId} />
              )}
            </div>
          )}

          {/* PRIVACY VIEW */}
          {view === ViewState.PRIVACY && <PrivacyPolicyPage />}

          {/* SUBSCRIPTION VIEW */}
          {view === ViewState.SUBSCRIPTION && (
            <SubscriptionView user={user} activeBusiness={activeBusiness} />
          )}

        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <MobileNav view={view} setView={setView} />

      <JoinStoreFlow />

      <NamePrompt />

      {/* EditItemModal migrated to InventoryPage */}



      {/* MetaManagerModal migrated to InventoryPage */}

      {/* 🆕 WASTAGE MODAL */}
      {/* WastageModal migrated to InventoryPage */}

      {/* 🆕 INVENTORY SETUP WIZARD - Moved to InventoryPage */}

    </div>
  );
}
