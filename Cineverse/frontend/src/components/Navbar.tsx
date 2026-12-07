'use client';

import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Ticket, LogOut, User as UserIcon, Sparkles } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';

export function Navbar() {
  const { user, isLoading, openAuthModal, logout } = useAuth();
  const router = useRouter();

  const handleMyTicketsClick = (e: React.MouseEvent) => {
    if (!user) {
      e.preventDefault();
      openAuthModal('Sign in to view your active seat holds and QR tickets', () => {
        router.push('/bookings');
      });
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        {/* Brand Logo */}
        <Link href="/" className="group flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm transition group-hover:bg-indigo-700">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="flex items-center">
            <span className="text-lg font-extrabold tracking-tight text-slate-900">
              Cineverse
            </span>
            <span className="ml-2 hidden rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-700 sm:inline-block">
              Live Engine
            </span>
          </div>
        </Link>

        {/* Navigation & Auth Actions */}
        <nav className="flex items-center gap-3 sm:gap-5">
          <Link
            href="/"
            className="text-sm font-semibold text-slate-700 transition hover:text-indigo-600"
          >
            Events
          </Link>

          <Link
            href="/bookings"
            onClick={handleMyTicketsClick}
            className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 transition hover:text-indigo-600"
          >
            <Ticket className="h-4 w-4 text-indigo-600" />
            <span>My Tickets</span>
          </Link>

          <div className="h-5 w-px bg-slate-200" />

          {isLoading ? (
            <div className="h-8 w-20 animate-pulse rounded-lg bg-slate-200" />
          ) : user ? (
            <div className="flex items-center gap-2.5">
              <div className="hidden items-center gap-2 rounded-full border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs text-slate-800 sm:flex">
                <UserIcon className="h-3.5 w-3.5 text-indigo-600" />
                <span className="max-w-[130px] truncate font-semibold">{user.name}</span>
              </div>
              <button
                onClick={logout}
                title="Log out"
                className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>
          ) : (
            <button
              onClick={() => openAuthModal()}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-700"
            >
              Sign In
            </button>
          )}
        </nav>
      </div>
    </header>
  );
}