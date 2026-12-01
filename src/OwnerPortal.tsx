import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { User } from 'firebase/auth';

import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from 'firebase/auth';

import {
  collection,
  onSnapshot
} from 'firebase/firestore';

import { auth, authPersistence, db } from './firebase';
import { subscribeToRooms, ROOM_LIST } from './roomService';
import type { Room, RoomStatus } from './roomService';

import './OwnerPortal.css';

const OWNER_EMAIL = 'arcadiatouristhome@gmail.com';

type HotelTransaction = {
  id: string;
  serialNumber?: string;
  guestId?: string;
  roomNumber?: string | number;
  transactionType?: 'CHECK-IN' | 'CHECK-OUT';
  transactionDateTime?: string;
  transactionDate?: string;
  guestName?: string;
  address?: string;
  purposeOfStay?: string;
  numberOfGuests?: string | number;
  manualEntry?: boolean;
  createdAt?: {
    toMillis?: () => number;
  };
};

type TransactionFilter =
  | '10days'
  | '1month'
  | '3months'
  | '6months'
  | '1year'
  | 'custom';

function getRoomStatus(room: Room): RoomStatus {
  if (room.status) return room.status;
  return room.occupied ? 'occupied' : 'vacant';
}

function formatCountdown(checkOut: string | null, now: number): string {
  if (!checkOut) return 'CHECKOUT TIME NOT SET';

  const remaining = new Date(checkOut).getTime() - now;

  if (Number.isNaN(remaining)) return 'INVALID CHECKOUT TIME';
  if (remaining <= 0) return 'CHECKOUT DUE';

  const totalMinutes = Math.floor(remaining / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) return `${days}d ${hours}h ${minutes}m remaining`;

  return `${hours}h ${minutes}m remaining`;
}

function getGuestName(record: HotelTransaction): string {
  return record.guestName || 'Not entered';
}

function getAddress(record: HotelTransaction): string {
  return record.address || 'Not entered';
}

function getGuestCount(record: HotelTransaction): string | number {
  return record.numberOfGuests ?? 'Not entered';
}

function getTransactionTime(record: HotelTransaction): number {
  return (
    record.createdAt?.toMillis?.() ||
    (record.transactionDateTime
      ? new Date(record.transactionDateTime).getTime()
      : 0)
  );
}

function getIndiaDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function getDateDaysAgo(days: number): string {
  const date = new Date(`${getIndiaDate()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function getDateMonthsAgo(months: number): string {
  const date = new Date(`${getIndiaDate()}T00:00:00Z`);
  const originalDay = date.getUTCDate();

  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);

  const lastDayOfTargetMonth = new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      0
    )
  ).getUTCDate();

  date.setUTCDate(
    Math.min(originalDay, lastDayOfTargetMonth)
  );

  return date.toISOString().slice(0, 10);
}

export default function OwnerPortal() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [email, setEmail] = useState(OWNER_EMAIL);
  const [password, setPassword] = useState('');

  const [error, setError] = useState('');
  const [transactions, setTransactions] = useState<HotelTransaction[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);

  const [loading, setLoading] = useState(true);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [now, setNow] = useState(Date.now());

  const [transactionFilter, setTransactionFilter] =
    useState<TransactionFilter>('10days');

  const [customFromDate, setCustomFromDate] = useState(
    getDateMonthsAgo(1)
  );
  const [customToDate, setCustomToDate] = useState(getIndiaDate());

  // Authentication
  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    authPersistence
      .then(() => {
        if (cancelled) return;

        unsubscribe = onAuthStateChanged(
          auth,
          (currentUser) => {
            setUser(currentUser);
            setAuthChecked(true);
          },
          (authError) => {
            console.error('Owner authentication error:', authError);
            setError('Unable to initialise authentication. Please reload.');
            setAuthChecked(true);
            setLoading(false);
          }
        );
      })
      .catch((authError) => {
        console.error('Authentication setup error:', authError);
        setError('Firebase authentication could not be started.');
        setAuthChecked(true);
        setLoading(false);
      });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  // Live transaction history
  useEffect(() => {
    if (!user || user.email?.toLowerCase() !== OWNER_EMAIL) {
      setTransactions([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    const unsubscribe = onSnapshot(
      collection(db, 'transactions'),
      (snapshot) => {
        const records = snapshot.docs.map((transactionDoc) => ({
          id: transactionDoc.id,
          ...transactionDoc.data()
        })) as HotelTransaction[];

        setTransactions(records);
        setLoading(false);
      },
      (snapshotError) => {
        console.error('Transaction records error:', snapshotError);
        setError(
          'Unable to load transaction records. Check Firestore permissions.'
        );
        setLoading(false);
      }
    );

    return unsubscribe;
  }, [user]);

  // Live room status updates
  useEffect(() => {
    if (!user || user.email?.toLowerCase() !== OWNER_EMAIL) {
      setRooms([]);
      setRoomsLoading(false);
      return;
    }

    setRoomsLoading(true);

    const unsubscribe = subscribeToRooms(
      (updatedRooms) => {
        setRooms(updatedRooms);
        setRoomsLoading(false);
      },
      (roomError) => {
        console.error('Manager room status error:', roomError);
        setError('Unable to load live room status.');
        setRoomsLoading(false);
      }
    );

    return unsubscribe;
  }, [user]);

  // Refresh countdown every 30 seconds
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 30000);

    return () => window.clearInterval(timer);
  }, []);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');

    if (email.trim().toLowerCase() !== OWNER_EMAIL) {
      setError('This account is not authorised for the manager portal.');
      return;
    }

    try {
      await authPersistence;

      await signInWithEmailAndPassword(
        auth,
        email.trim(),
        password
      );

      setPassword('');
    } catch (loginError) {
      console.error('Owner login error:', loginError);

      const firebaseError = loginError as {
        code?: string;
      };

      switch (firebaseError.code) {
        case 'auth/invalid-credential':
        case 'auth/wrong-password':
        case 'auth/user-not-found':
          setError('Email or password is incorrect.');
          break;

        case 'auth/unauthorized-domain':
          setError('This website domain is not authorised in Firebase.');
          break;

        case 'auth/operation-not-allowed':
          setError('Email and Password login is not enabled in Firebase.');
          break;

        case 'auth/too-many-requests':
          setError('Too many login attempts. Please wait and try again.');
          break;

        default:
          setError('Login failed. Please check your connection and credentials.');
      }
    }
  }

  async function handleLogout() {
    try {
      await signOut(auth);
      setTransactions([]);
      setRooms([]);
      setPassword('');
      setError('');
    } catch (logoutError) {
      console.error('Logout error:', logoutError);
      setError('Unable to log out. Please try again.');
    }
  }

  function handlePrint() {
    if (transactionFilter === 'custom') {
      if (!customFromDate || !customToDate) {
        setError('Please select both From Date and To Date.');
        return;
      }

      if (customFromDate > customToDate) {
        setError('From Date cannot be later than To Date.');
        return;
      }
    }

    setError('');
    window.print();
  }

  const today = getIndiaDate();

  const sortedTransactions = useMemo(
    () =>
      [...transactions].sort(
        (a, b) => getTransactionTime(b) - getTransactionTime(a)
      ),
    [transactions]
  );

  // Recent bookings include CHECK-IN events only.
  const checkInTransactions = sortedTransactions.filter(
    (record) => record.transactionType === 'CHECK-IN'
  );

  const recentBookings = checkInTransactions.slice(0, 10);

  // Today's booking count includes CHECK-IN events only.
  const todayBookings = checkInTransactions.filter((record) => {
    const date =
      record.transactionDate ||
      record.transactionDateTime?.slice(0, 10) ||
      '';

    return date === today;
  }).length;

  // All transactions include both CHECK-IN and CHECK-OUT.
  const filteredTransactions = useMemo(() => {
    let startDate = '';
    let endDate = today;

    switch (transactionFilter) {
      case '10days':
        startDate = getDateDaysAgo(9);
        break;

      case '1month':
        startDate = getDateMonthsAgo(1);
        break;

      case '3months':
        startDate = getDateMonthsAgo(3);
        break;

      case '6months':
        startDate = getDateMonthsAgo(6);
        break;

      case '1year':
        startDate = getDateMonthsAgo(12);
        break;

      case 'custom':
        startDate = customFromDate;
        endDate = customToDate;
        break;
    }

    if (!startDate || !endDate || startDate > endDate) {
      return [];
    }

    return sortedTransactions.filter((record) => {
      const transactionDate =
        record.transactionDate ||
        record.transactionDateTime?.slice(0, 10) ||
        '';

      return (
        transactionDate !== '' &&
        transactionDate >= startDate &&
        transactionDate <= endDate &&
        (record.transactionType === 'CHECK-IN' ||
          record.transactionType === 'CHECK-OUT')
      );
    });
  }, [
    sortedTransactions,
    transactionFilter,
    customFromDate,
    customToDate,
    today
  ]);

  const customDateError =
    transactionFilter === 'custom' &&
    customFromDate &&
    customToDate &&
    customFromDate > customToDate;

  const totalRooms = rooms.length || ROOM_LIST.length;

  const totalAcRooms = rooms.length
    ? rooms.filter((room) => room.type === 'AC').length
    : ROOM_LIST.filter((room) => room.type === 'AC').length;

  const totalNonAcRooms = rooms.length
    ? rooms.filter((room) => room.type === 'Non-AC').length
    : ROOM_LIST.filter((room) => room.type === 'Non-AC').length;

  const vacantAcRooms = rooms.filter(
    (room) => room.type === 'AC' && getRoomStatus(room) === 'vacant'
  ).length;

  const vacantNonAcRooms = rooms.filter(
    (room) => room.type === 'Non-AC' && getRoomStatus(room) === 'vacant'
  ).length;

  const vacantCount = rooms.filter(
    (room) => getRoomStatus(room) === 'vacant'
  ).length;

  const cleaningAcRooms = rooms.filter(
    (room) => room.type === 'AC' && getRoomStatus(room) === 'cleaning'
  ).length;

  const cleaningNonAcRooms = rooms.filter(
    (room) => room.type === 'Non-AC' && getRoomStatus(room) === 'cleaning'
  ).length;

  const cleaningCount = rooms.filter(
    (room) => getRoomStatus(room) === 'cleaning'
  ).length;

  if (!authChecked) {
    return (
      <div className="owner-loading">
        <h2>ARCADIA TOURIST HOME</h2>
        <p>Loading manager portal...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="owner-login-page">
        <form className="owner-login-card" onSubmit={handleLogin}>
          <h1>ARCADIA TOURIST HOME</h1>
          <h2>Manager Login</h2>
          <p>Private management access</p>

          <label>Email address</label>
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />

          <label>Password</label>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            placeholder="Enter your password"
          />

          {error && <div className="owner-error">{error}</div>}

          <button type="submit">Login to Manager Portal</button>
        </form>
      </div>
    );
  }

  if (user.email?.toLowerCase() !== OWNER_EMAIL) {
    return (
      <div className="owner-login-page">
        <div className="owner-login-card">
          <h2>Access denied</h2>
          <p>This account does not have manager access.</p>
          <button onClick={handleLogout}>Logout</button>
        </div>
      </div>
    );
  }

  return (
    <div className="owner-dashboard">
      <header className="owner-header">
        <div>
          <h1>ARCADIA TOURIST HOME</h1>
          <p>Management Dashboard</p>
        </div>

        <button onClick={handleLogout}>Logout</button>
      </header>

      <main className="owner-main">
        <section className="owner-overview">
          <h2>Hotel Overview</h2>
          <p>Live hotel summary</p>

          {error && <div className="owner-error">{error}</div>}

          <div className="owner-stats">
            <div className="owner-stat">
              <span>Total Rooms</span>
              <strong>{totalRooms}</strong>
              <small>
                AC: {totalAcRooms} &nbsp; | &nbsp;
                Non-AC: {totalNonAcRooms}
              </small>
            </div>

            <div className="owner-stat">
              <span>Vacant Ready</span>
              <strong>{vacantCount}</strong>
              <small>
                AC vacant: {vacantAcRooms} &nbsp; | &nbsp;
                Non-AC vacant: {vacantNonAcRooms}
              </small>
            </div>

            <div
              className="owner-stat"
              style={
                cleaningCount > 0
                  ? {
                      borderLeft: '4px solid #f59e0b',
                      backgroundColor: '#fffbeb'
                    }
                  : undefined
              }
            >
              <span>Needs Cleaning</span>
              <strong style={cleaningCount > 0 ? { color: '#b45309' } : undefined}>
                {cleaningCount}
              </strong>
              <small>
                AC: {cleaningAcRooms} &nbsp; | &nbsp;
                Non-AC: {cleaningNonAcRooms}
              </small>
            </div>

            <div className="owner-stat">
              <span>Today's Bookings</span>
              <strong>{todayBookings}</strong>
              <small>Check-ins recorded today</small>
            </div>
          </div>
        </section>

        <section className="owner-section">
          <h2>Live Room Status</h2>
          <p>
            Read-only room availability, updated automatically from Firebase.
          </p>

          {roomsLoading ? (
            <p>Loading room status...</p>
          ) : (
            <>
              {(['Non-AC', 'AC'] as const).map((type) => (
                <div key={type} className="owner-room-group">
                  <h3>{type.toUpperCase()} ROOMS</h3>

                  <div className="owner-room-grid">
                    {rooms
                      .filter((room) => room.type === type)
                      .map((room) => {
                        const status = getRoomStatus(room);

                        return (
                          <div
                            key={room.number}
                            className={`owner-room ${
                              status === 'occupied'
                                ? 'owner-room-occupied'
                                : status === 'cleaning'
                                  ? 'owner-room-cleaning'
                                  : 'owner-room-vacant'
                            }`}
                            style={
                              status === 'cleaning'
                                ? {
                                    backgroundColor: '#fef3c7',
                                    borderColor: '#f59e0b',
                                    color: '#92400e'
                                  }
                                : undefined
                            }
                          >
                            <strong className="owner-room-number">
                              {room.number}
                            </strong>

                            <strong>
                              {status === 'occupied'
                                ? 'OCCUPIED'
                                : status === 'cleaning'
                                  ? 'NEEDS CLEANING'
                                  : 'VACANT'}
                            </strong>

                            {status === 'occupied' && (
                              <>
                                <div className="owner-room-guest">
                                  {room.manualOccupied
                                    ? 'Not entered'
                                    : room.guestName || 'Not entered'}
                                </div>

                                <div className="owner-room-countdown">
                                  {formatCountdown(room.checkOut, now)}
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              ))}
            </>
          )}
        </section>

        <section className="owner-section">
          <h2>10 Most Recent Bookings</h2>
          <p>Latest 10 check-ins from room dashboard and Guest Register.</p>

          {loading ? (
            <p>Loading recent check-ins...</p>
          ) : recentBookings.length === 0 ? (
            <p>No check-in transactions found.</p>
          ) : (
            <div className="owner-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Serial Number</th>
                    <th>Guest Name</th>
                    <th>Room</th>
                    <th>Date of Visit</th>
                    <th>Check-in</th>
                    <th>Purpose of Stay</th>
                    <th>Guests</th>
                    <th>Status</th>
                  </tr>
                </thead>

                <tbody>
                  {recentBookings.map((record) => (
                    <tr key={record.id}>
                      <td>{record.serialNumber || '-'}</td>
                      <td>{getGuestName(record)}</td>
                      <td>{record.roomNumber || '-'}</td>
                      <td>{record.transactionDate || '-'}</td>
                      <td>{record.transactionDateTime || '-'}</td>
                      <td>{record.purposeOfStay || '-'}</td>
                      <td>{getGuestCount(record)}</td>
                      <td>CHECK-IN</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="owner-section owner-print-area">
          <div className="owner-booking-heading">
            <div>
              <h2>All Transactions</h2>
              <p>Complete check-in and checkout history.</p>
            </div>

            <div className="owner-booking-controls">
              <label htmlFor="transaction-period">Show records:</label>

              <select
                id="transaction-period"
                value={transactionFilter}
                onChange={(event) =>
                  setTransactionFilter(
                    event.target.value as TransactionFilter
                  )
                }
              >
                <option value="10days">Last 10 Days</option>
                <option value="1month">Last 1 Month</option>
                <option value="3months">Last 3 Months</option>
                <option value="6months">Last 6 Months</option>
                <option value="1year">Last 1 Year</option>
                <option value="custom">Custom Date Range</option>
              </select>

              {transactionFilter === 'custom' && (
                <>
                  <label htmlFor="custom-from-date">From Date:</label>
                  <input
                    id="custom-from-date"
                    type="date"
                    value={customFromDate}
                    max={customToDate || today}
                    onChange={(event) =>
                      setCustomFromDate(event.target.value)
                    }
                  />

                  <label htmlFor="custom-to-date">To Date:</label>
                  <input
                    id="custom-to-date"
                    type="date"
                    value={customToDate}
                    min={customFromDate || undefined}
                    max={today}
                    onChange={(event) =>
                      setCustomToDate(event.target.value)
                    }
                  />
                </>
              )}

              <button
                type="button"
                className="owner-print-button"
                onClick={handlePrint}
                disabled={Boolean(customDateError)}
              >
                PRINT / SAVE PDF
              </button>
            </div>
          </div>

          {customDateError && (
            <p className="owner-error">
              From Date cannot be later than To Date.
            </p>
          )}

          <p className="owner-record-count">
            Transactions found: {filteredTransactions.length}
          </p>

          {loading ? (
            <p>Loading transactions...</p>
          ) : filteredTransactions.length === 0 ? (
            <p>No transactions found for this period.</p>
          ) : (
            <div className="owner-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Serial Number</th>
                    <th>Transaction</th>
                    <th>Guest Name</th>
                    <th>Address</th>
                    <th>Purpose of Stay</th>
                    <th>Room</th>
                    <th>Date</th>
                    <th>Date and Time</th>
                    <th>Guests</th>
                  </tr>
                </thead>

                <tbody>
                  {filteredTransactions.map((record) => (
                    <tr key={record.id}>
                      <td>{record.serialNumber || '-'}</td>
                      <td>{record.transactionType || '-'}</td>
                      <td>{getGuestName(record)}</td>
                      <td>{getAddress(record)}</td>
                      <td>{record.purposeOfStay || '-'}</td>
                      <td>{record.roomNumber || '-'}</td>
                      <td>{record.transactionDate || '-'}</td>
                      <td>{record.transactionDateTime || '-'}</td>
                      <td>{getGuestCount(record)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}