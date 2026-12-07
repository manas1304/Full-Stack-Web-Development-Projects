'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Calendar, Clock, MapPin, Film, Music, Mic2, Sparkles, AlertCircle } from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import type { EventItem } from '@/types/cineverse';

const CATEGORIES = ['ALL', 'Movie', 'Concert', 'Comedy'] as const;

export default function HomePage() {
  const [events, setEvents] = useState<EventItem[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadEvents = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ events: EventItem[] }>('/events');
      setEvents(data.events);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not connect to Cineverse backend. Make sure port 5000 is running.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEvents();
  }, []);

  const filteredEvents =
    selectedCategory === 'ALL'
      ? events
      : events.filter((e) => e.category.toLowerCase() === selectedCategory.toLowerCase());

  const getCategoryIcon = (category: string) => {
    switch (category.toLowerCase()) {
      case 'movie':
        return <Film className="h-3.5 w-3.5 text-indigo-600" />;
      case 'concert':
        return <Music className="h-3.5 w-3.5 text-indigo-600" />;
      case 'comedy':
        return <Mic2 className="h-3.5 w-3.5 text-indigo-600" />;
      default:
        return <Sparkles className="h-3.5 w-3.5 text-indigo-600" />;
    }
  };

  return (
    <div className="space-y-8">
      {/* Hero Header */}
      <section className="rounded-3xl border border-slate-200 bg-gradient-to-br from-white via-indigo-50/40 to-slate-100 p-6 shadow-sm sm:p-10">
        <div className="max-w-2xl space-y-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Redis TTL Holds + PostgreSQL Row-Level Locking</span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            Book live shows without double-booking anxiety.
          </h1>
          <p className="text-sm leading-relaxed text-slate-600 sm:text-base">
            Pick an event and showtime below to enter the real-time auditorium map. Selected seats
            are atomically held for 10 minutes while you check out.
          </p>
        </div>

        {/* Category Filter Pills */}
        <div className="mt-6 flex flex-wrap gap-2">
          {CATEGORIES.map((category) => {
            const active = selectedCategory === category;
            return (
              <button
                key={category}
                onClick={() => setSelectedCategory(category)}
                className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'border border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700'
                }`}
              >
                {category === 'ALL' ? 'All Experiences' : `${category}s`}
              </button>
            );
          })}
        </div>
      </section>

      {/* Error State */}
      {error && (
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-800">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-5 w-5 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
          <button
            onClick={loadEvents}
            className="shrink-0 rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading ? (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-96 animate-pulse rounded-2xl border border-slate-200 bg-white"
            />
          ))}
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {filteredEvents.map((event) => (
            <article
              key={event.id}
              className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:border-slate-300 hover:shadow-md"
            >
              {/* Poster Banner */}
              <div className="relative h-48 w-full overflow-hidden bg-slate-900">
                {event.posterUrl && (
                  <img
                    src={event.posterUrl}
                    alt={event.title}
                    className="h-full w-full object-cover transition duration-300 hover:scale-105"
                  />
                )}
                <span className="absolute left-3.5 top-3.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white/95 px-2.5 py-1 text-xs font-bold text-slate-800 shadow-sm backdrop-blur-md">
                  {getCategoryIcon(event.category)}
                  {event.category}
                </span>
              </div>

              {/* Event Content */}
              <div className="flex flex-1 flex-col justify-between p-5">
                <div className="space-y-2">
                  <h2 className="text-lg font-bold leading-snug text-slate-900">{event.title}</h2>
                  <p className="line-clamp-2 text-xs leading-relaxed text-slate-600">
                    {event.description}
                  </p>
                  <div className="flex items-center gap-1.5 pt-1 text-xs font-medium text-slate-700">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                    <span className="truncate">
                      {event.venue}, {event.city}
                    </span>
                  </div>
                </div>

                {/* Showtime Pills with High-Contrast Hover */}
                <div className="mt-5 border-t border-slate-100 pt-4">
                  <p className="mb-2.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <Calendar className="h-3.5 w-3.5 text-indigo-600" />
                    Select Showtime
                  </p>
                  <div className="flex flex-col gap-2">
                    {event.shows.map((show) => {
                      const dt = new Date(show.startTime);
                      const dateLabel = dt.toLocaleDateString('en-IN', {
                        weekday: 'short',
                        day: 'numeric',
                        month: 'short',
                      });
                      const timeLabel = dt.toLocaleTimeString('en-IN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      });

                      return (
                        <Link
                          key={show.id}
                          href={`/shows/${show.id}`}
                          className="group flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs transition hover:border-indigo-600 hover:bg-indigo-600"
                        >
                          <div className="flex items-center gap-2">
                            <Clock className="h-3.5 w-3.5 text-emerald-600 transition group-hover:text-emerald-200" />
                            <span className="font-bold text-slate-900 transition group-hover:text-white">
                              {timeLabel}
                            </span>
                            <span className="font-medium text-slate-500 transition group-hover:text-indigo-100">
                              • {dateLabel}
                            </span>
                          </div>
                          <span className="text-[11px] font-bold text-indigo-600 transition group-hover:translate-x-0.5 group-hover:text-white">
                            {show.screenName} →
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}