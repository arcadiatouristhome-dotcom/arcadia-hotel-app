import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';

import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User
} from 'firebase/auth';

import { auth, authPersistence } from './firebase';
import GuestRegister from './GuestRegister';
import OwnerPortal from './OwnerPortal';

import {
  initializeRooms,
  subscribeToRooms,
  markRoomOccupied,
  confirmRoomCheckout,
  markRoomClean
} from './roomService';

import type { Room, RoomStatus } from './roomService';

function getRoomStatus(room: Room): RoomStatus {
  if (room.status) return room.status;
  return room.occupied ? 'occupied' : 'vacant';
}

function formatCountdown(checkOut: string | null): string {
  if (!checkOut) return 'CHECKOUT TIME NOT SET';

  const remaining = new Date(checkOut).getTime() - Date.now();

  if (Number.isNaN(remaining)) return 'INVALID CHECKOUT TIME';
  if (remaining <= 0) return 'CHECKOUT DUE';

  const totalMinutes = Math.floor(remaining / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;

  return days > 0
    ? `${days}d ${hours}h${minutes}m remaining`
    : `${hours}h${minutes}m remaining`;
}

function checkIsOwnerPortal(): boolean {
  const currentPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  const currentHash = window.location.hash.replace(/\/+$/, '').toLowerCase();
  const searchParams = new URLSearchParams(window.location.search);

  return (
    currentPath.endsWith('/owner-portal') ||
    currentHash === '#/owner-portal' ||
    currentHash === '#owner-portal' ||
    searchParams.get('portal') === 'owner'
  );
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const [email, setEmail] = useState('arcadiatouristhome@gmail.com');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');

  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [roomError, setRoomError] = useState('');
  const [roomActionLoading, setRoomActionLoading] = useState<number | null>(null);

  const [showRegister, setShowRegister] = useState(false);
  const [preselectedRoom, setPreselectedRoom] = useState<string>('');
  const [, setClock] = useState(Date.now());
  const [isOwnerPortal, setIsOwnerPortal] = useState<boolean>(checkIsOwnerPortal);

  useEffect(() => {
    const handleLocationChange = () => {
      setIsOwnerPortal(checkIsOwnerPortal());
    };

    window.addEventListener('hashchange', handleLocationChange);
    window.addEventListener('popstate', handleLocationChange);

    return () => {
      window.removeEventListener('hashchange', handleLocationChange);
      window.removeEventListener('popstate', handleLocationChange);
    };
  }, []);

  useEffect(() => {
    let unsubscribe = () => {};

    authPersistence
      .then(() => {
        unsubscribe = onAuthStateChanged(auth, (currentUser) => {
          setUser(currentUser);
          setLoading(false);
        });
      })
      .catch((error) => {
        console.error('Authentication setup error:', error);
        setLoginError(
          'Authentication setup failed: ' + error.message
        );
        setLoading(false);
      });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) {
      setRooms([]);
      setRoomsLoading(false);
      return;
    }

    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    setRoomsLoading(true);
    setRoomError('');

    initializeRooms()
      .then(() => {
        if (cancelled) return;

        unsubscribe = subscribeToRooms(
          (updatedRooms) => {
            setRooms(updatedRooms);
            setRoomsLoading(false);
          },
          (error) => {
            setRoomError(error.message);
            setRoomsLoading(false);
          }
        );
      })
      .catch((error) => {
        console.error('Room initialization error:', error);
        setRoomError(
          'Unable to initialize rooms. Check Firebase connection.'
        );
        setRoomsLoading(false);
      });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [user]);

  useEffect(() => {
    const timer = window.setInterval(
      () => setClock(Date.now()),
      30000
    );

    return () => window.clearInterval(timer);
  }, []);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginError('');

    try {
      await authPersistence;
      await signInWithEmailAndPassword(
        auth,
        email.trim(),
        password
      );
    } catch (error) {
      const firebaseError = error as {
        code?: string;
        message?: string;
      };

      let explanation = firebaseError.message || 'Unknown error';

      switch (firebaseError.code) {
        case 'auth/invalid-credential':
        case 'auth/wrong-password':
        case 'auth/user-not-found':
          explanation = 'Email or password is incorrect.';
          break;

        case 'auth/unauthorized-domain':
          explanation = 'This website domain is not authorised in Firebase.';
          break;

        case 'auth/operation-not-allowed':
          explanation = 'Email and Password sign-in is not enabled.';
          break;

        case 'auth/network-request-failed':
          explanation = 'Network connection failed.';
          break;

        case 'auth/too-many-requests':
          explanation = 'Too many login attempts. Please wait.';
          break;
      }

      setLoginError(
        `${firebaseError.code || 'unknown'}: ${explanation}` ); } }  async function handleLogout() { await signOut(auth); setShowRegister(false); setPreselectedRoom(''); }  async function handleRoomClick(room: Room) { setRoomError(''); const status = getRoomStatus(room);  // 1. VACANT -> Open Guest Register pre-selected to this room if (status === 'vacant') { setPreselectedRoom(String(room.number)); setShowRegister(true); return; }  setRoomActionLoading(room.number);  try { // 2. OCCUPIED -> Confirm actual checkout & move to CLEANING if (status === 'occupied') { const guestLabel = room.guestName && room.guestName !== 'Not entered' ? ` (${room.guestName})`
            : '';

        const confirmed = window.confirm(
          `Confirm actual checkout for Room ${room.number}${guestLabel}?\n\nThis will log the checkout and mark the room as Needs Cleaning.`
        );

        if (!confirmed) return;

        await confirmRoomCheckout(room.number);
        return;
      }

      // 3. CLEANING -> Confirm housekeeping done & mark VACANT
      if (status === 'cleaning') {
        const cleaned = window.confirm(
          `Mark Room ${room.number} as Clean & Ready for guests?`
        );

        if (!cleaned) return;

        await markRoomClean(room.number);
      }
    } catch (error) {
      console.error('Room status update error:', error);

      setRoomError(
        error instanceof Error
          ? error.message
          : 'Unable to update room status.'
      );
    } finally {
      setRoomActionLoading(null);
    }
  }

  async function handleQuickOccupy(
    event: React.MouseEvent,
    roomNumber: number
  ) {
    event.stopPropagation();
    setRoomError('');

    const confirmed = window.confirm(
      `Quick check-in for Room ${roomNumber} without guest details?\n\nYou can still record guest details in Guest Register later.`
    );

    if (!confirmed) return;

    setRoomActionLoading(roomNumber);

    try {
      await markRoomOccupied(roomNumber);
    } catch (error) {
      console.error('Quick occupy error:', error);
      setRoomError(
        error instanceof Error
          ? error.message
          : 'Unable to mark room occupied.'
      );
    } finally {
      setRoomActionLoading(null);
    }
  }

  const occupiedCount = rooms.filter(
    (room) => getRoomStatus(room) === 'occupied'
  ).length;

  const cleaningCount = rooms.filter(
    (room) => getRoomStatus(room) === 'cleaning'
  ).length;

  const vacantCount = rooms.filter(
    (room) => getRoomStatus(room) === 'vacant'
  ).length;

  if (isOwnerPortal) {
    return <OwnerPortal />;
  }

  if (loading) {
    return (
      <div className="loading-screen">
        <h2>ARCADIA TOURIST HOME</h2>
        <p>Loading...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="login-screen">
        <form className="login-card" onSubmit={handleLogin}>
          <h1>ARCADIA TOURIST HOME</h1>
          <p className="login-subtitle">
            Hotel Management System
          </p>

          <label>Email Address</label>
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
            placeholder="Enter your ARCADIA password"
            required
          />

          {loginError && (
            <p className="login-error">{loginError}</p>
          )}

          <button type="submit" className="login-button">
            LOGIN
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="app-container">
      <header className="top-header">
        <div>
          <h1>ARCADIA TOURIST HOME</h1>
          <p>Hotel Management System</p>
        </div>

        <button
          className="logout-button"
          onClick={handleLogout}
        >
          LOGOUT
        </button>
      </header>

      <nav className="main-navigation">
        <button
          className={!showRegister ? 'nav-button active' : 'nav-button'}
          onClick={() => {
            setShowRegister(false);
            setPreselectedRoom('');
          }}
        >
          ROOM DASHBOARD
        </button>

        <button
          className={showRegister ? 'nav-button active' : 'nav-button'}
          onClick={() => setShowRegister(true)}
        >
          GUEST REGISTER
        </button>
      </nav>

      {showRegister ? (
        <GuestRegister
          initialRoomNumber={preselectedRoom}
          onCheckInSuccess={() => {
            setPreselectedRoom('');
            setShowRegister(false);
          }}
        />
      ) : (
        <main className="dashboard">
          <h2>ROOM DASHBOARD</h2>

          {roomError && (
            <p className="register-message error">
              {roomError}
            </p>
          )}

          {roomsLoading ? (
            <p>Loading room availability...</p>
          ) : (
            <>
              <section className="summary-cards">
                <div className="summary-card total-card">
                  <span>Total Rooms</span>
                  <strong>{rooms.length}</strong>
                </div>

                <div className="summary-card vacant-card">
                  <span>Vacant Ready</span>
                  <strong>{vacantCount}</strong>
                </div>

                <div className="summary-card occupied-card">
                  <span>Occupied Rooms</span>
                  <strong>{occupiedCount}</strong>
                </div>

                <div className="summary-card cleaning-card">
                  <span>Needs Cleaning</span>
                  <strong>{cleaningCount}</strong>
                </div>
              </section>

              {(['Non-AC', 'AC'] as const).map((type) => (
                <section className="room-section" key={type}>
                  <h3>{type.toUpperCase()} ROOMS</h3>

                  <div className="room-grid">
                    {rooms
                      .filter((room) => room.type === type)
                      .map((room) => {
                        const status = getRoomStatus(room);

                        return (
                          <div key={room.number} className="room-tile-wrapper">
                            <button
                              type="button"
                              className={`room-tile ${status}`}
                              onClick={() => handleRoomClick(room)}
                              disabled={roomActionLoading === room.number}
                              title={
                                status === 'occupied'
                                  ? 'Click to confirm actual checkout'
                                  : status === 'cleaning'
                                    ? 'Click to mark room clean and ready'
                                    : 'Click to open Guest Register for this room'
                              }
                            >
                              <strong className="room-number">
                                {room.number}
                              </strong>

                              {status === 'occupied' &&
                                room.guestName &&
                                room.guestName !== 'Not entered' && (
                                  <span className="room-guest-name">
                                    {room.guestName}
                                  </span>
                                )}

                              <span className="room-countdown">
                                {roomActionLoading === room.number
                                  ? 'PROCESSING...'
                                  : status === 'occupied'
                                    ? formatCountdown(room.checkOut)
                                    : status === 'cleaning'
                                      ? 'NEEDS CLEANING'
                                      : 'VACANT'}
                              </span>
                            </button>

                            {status === 'vacant' && (
                              <button
                                type="button"
                                className="quick-occupy-btn"
                                onClick={(e) =>
                                  handleQuickOccupy(e, room.number)
                                }
                                disabled={roomActionLoading === room.number}
                                title="Quick check-in without guest details"
                              >
                                Quick Occupy
                              </button>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </section>
              ))}
            </>
          )}

          <p className="room-instruction">
            Click a green <strong>Vacant</strong> room to register a guest
            (or use <em>Quick Occupy</em>). Click a red{' '}
            <strong>Occupied</strong> room to confirm checkout (moves to
            housekeeping). Click an amber <strong>Needs Cleaning</strong>{' '}
            room once cleaned to mark it vacant.
          </p>
        </main>
      )}
    </div>
  );
}

export default App;