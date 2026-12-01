import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { SchoolLogo } from './SchoolLogo';
import { LogOut, Clock, ShieldCheck, UserCheck, Menu } from 'lucide-react';

interface HeaderProps {
  showMenuButton?: boolean;
  onToggleMobileMenu?: () => void;
}

export const Header: React.FC<HeaderProps> = ({ showMenuButton = false, onToggleMobileMenu }) => {
  const { role, teacherProfile, learnerProfile, logout } = useAuth();
  const [nairobiTime, setNairobiTime] = useState<string>('');

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const timeStr = now.toLocaleTimeString('en-KE', {
        timeZone: 'Africa/Nairobi',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const dateStr = now.toLocaleDateString('en-KE', {
        timeZone: 'Africa/Nairobi',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
      setNairobiTime(`${dateStr} • ${timeStr} EAT`);
    };

    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <header className="bg-gradient-to-r from-emerald-900 via-emerald-800 to-teal-800 border-b border-emerald-700/80 text-white sticky top-0 z-40 shadow-md">
      <div className="w-full max-w-[1920px] mx-auto px-3 sm:px-5 md:px-6 xl:px-8">
        <div className="flex justify-between items-center min-h-16 py-1.5 gap-2">
          {/* Logo & School Identity */}
          <div className="flex items-center gap-2 sm:gap-3.5 min-w-0 flex-1">
            {showMenuButton && onToggleMobileMenu && (
              <button
                type="button"
                onClick={onToggleMobileMenu}
                aria-label="Open navigation menu"
                className="lg:hidden min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl text-white hover:bg-white/15 border border-white/25 shrink-0 transition-colors cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
            )}
            <div className="bg-white p-0.5 rounded-xl border border-white/40 shadow-xs shrink-0">
              <SchoolLogo className="w-9 h-9 sm:w-11 sm:h-11" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-extrabold text-white text-sm sm:text-base md:text-lg tracking-tight truncate">
                  SANGURUR COMPREHENSIVE SCHOOL
                </span>
                <span className="hidden sm:inline-block px-2 py-0.5 text-xs font-bold rounded-full bg-white/15 text-white border border-white/30 shrink-0">
                  SDLR
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
                <span className="font-semibold text-emerald-100 uppercase tracking-wider truncate">
                  Motto: Think, Code, Change the World
                </span>
                <span className="text-emerald-200/75 hidden md:inline shrink-0">•</span>
                <span className="text-emerald-50 hidden md:inline shrink-0">Digital Learner Register</span>
              </div>
            </div>
          </div>

          {/* Time & User Profile / Logout */}
          <div className="flex items-center gap-2 sm:gap-4 shrink-0">
            {/* Nairobi local timezone badge */}
            <div className="hidden lg:flex items-center space-x-1.5 text-sm font-medium text-emerald-50 bg-black/20 px-3 py-1.5 rounded-lg border border-white/20">
              <Clock className="w-4 h-4 text-emerald-200" />
              <span className="tabular-nums-sdlr">{nairobiTime || 'Nairobi Time (EAT)'}</span>
            </div>

            {/* User Info */}
            <div className="flex items-center gap-2 sm:gap-3 pl-2 sm:pl-3 border-l border-white/20">
              {role === 'learner' && learnerProfile ? (
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-full bg-white/15 text-white hidden xs:flex sm:flex items-center justify-center font-bold text-sm ring-1 ring-white/35 shrink-0">
                    <UserCheck className="w-4 h-4 sm:w-5 sm:h-5 text-white" />
                  </div>
                  <div className="text-left hidden sm:block min-w-0 max-w-[160px] lg:max-w-[220px]">
                    <p className="text-sm font-bold text-white leading-tight truncate">
                      {learnerProfile.fullName}
                    </p>
                    <p className="text-xs text-emerald-100 truncate">
                      ID: {learnerProfile.learnerId} • <span className="font-semibold text-white">Learner</span>
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-full bg-white/15 text-white hidden xs:flex sm:flex items-center justify-center font-bold text-sm ring-1 ring-white/35 shrink-0">
                    <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5 text-white" />
                  </div>
                  <div className="text-left hidden sm:block min-w-0 max-w-[160px] lg:max-w-[220px]">
                    <p className="text-sm font-bold text-white leading-tight truncate">
                      {teacherProfile?.fullName || 'Staff Teacher'}
                    </p>
                    <p className="text-xs text-emerald-100 truncate">
                      {teacherProfile?.role === 'admin' || teacherProfile?.role === 'super_admin' ? (
                        <span className="font-semibold text-amber-200">School Administrator</span>
                      ) : (
                        <span className="font-semibold text-white">Teacher</span>
                      )}
                    </p>
                  </div>
                </div>
              )}

              {/* Logout Button */}
              <button
                type="button"
                onClick={logout}
                title="Sign out of SDLR"
                aria-label="Sign out of SDLR"
                className="min-h-[44px] min-w-[44px] sm:min-w-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-sm font-semibold text-white bg-white/10 hover:bg-rose-600 hover:border-rose-500 rounded-xl transition-colors border border-white/25 shrink-0 cursor-pointer"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};
