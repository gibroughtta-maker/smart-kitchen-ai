
import React from 'react';
import { Refrigerator, ShoppingCart, ClipboardList } from 'lucide-react';
import { ViewState } from '../types';

interface Props {
  view: ViewState;
  setView: (view: ViewState) => void;
}

// Bottom bar holds the daily tools only; everything else lives in the hamburger menu (sidebar drawer).
const MobileNav: React.FC<Props> = ({ view, setView }) => {
  const navItems = [
    { id: ViewState.SHOPPING, label: 'Shop', icon: ShoppingCart },
    { id: ViewState.PREP, label: 'Prep', icon: ClipboardList },
    { id: ViewState.INVENTORY, label: 'Items', icon: Refrigerator },
  ];

  return (
    <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-[#e9e9e7] px-1 py-2 shadow-sm z-50">
      <div className="max-w-lg mx-auto flex items-center justify-around">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = view === item.id;

          return (
            <button
              key={item.id}
              onClick={() => setView(item.id)}
              className={`flex flex-col items-center justify-center flex-1 min-w-0 py-2 px-1 rounded-lg transition-all ${isActive
                  ? 'text-[#37352f]'
                  : 'text-[#9b9a97] hover:text-[#37352f]'
                }`}
            >
              <div className={`relative ${isActive ? 'scale-110' : ''} transition-transform`}>
                <Icon className={`w-6 h-6 ${isActive ? 'stroke-2' : ''}`} />
                {isActive && (
                  <div className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 bg-[#37352f] rounded-full" />
                )}
              </div>
              <span className={`text-xs mt-1 font-medium ${isActive ? 'font-semibold' : ''}`}>
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export default MobileNav;
