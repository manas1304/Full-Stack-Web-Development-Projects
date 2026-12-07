export interface User {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  role: 'USER' | 'ADMIN';
}

export interface ShowSummary {
  id: string;
  screenName: string;
  startTime: string;
}

export interface EventItem {
  id: string;
  title: string;
  description: string;
  category: string;
  venue: string;
  city: string;
  posterUrl?: string | null;
  shows: ShowSummary[];
}

export type LiveSeatStatus = 'AVAILABLE' | 'SELECTED_BY_ME' | 'LOCKED_BY_OTHER' | 'BOOKED';

export interface SeatItem {
  id: string;
  rowLabel: string;
  seatNumber: number;
  label: string;
  tier: string;
  price: number; // in paise
  status: LiveSeatStatus;
}

export interface ShowSeatMapData {
  show: {
    id: string;
    screenName: string;
    startTime: string;
    event: {
      id: string;
      title: string;
      category: string;
      venue: string;
      city: string;
    };
  };
  myHoldExpiresInSeconds: number | null;
  seats: SeatItem[];
}

export interface BookingItemDetail {
  id: string;
  price: number;
  seat: {
    id: string;
    rowLabel: string;
    seatNumber: number;
    tier: string;
  };
}

export interface Booking {
  id: string;
  userId: string;
  showId: string;
  totalAmount: number;
  status: 'PENDING' | 'CONFIRMED' | 'EXPIRED' | 'CANCELLED';
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  expiresAt: string;
  createdAt: string;
  items: BookingItemDetail[];
  show: {
    id: string;
    screenName: string;
    startTime: string;
    event: {
      id: string;
      title: string;
      category?: string;
      venue: string;
      city: string;
      posterUrl?: string | null;
    };
  };
}