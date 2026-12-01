
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp
} from 'firebase/firestore';

import type { Unsubscribe } from 'firebase/firestore';

import { auth, db } from './firebase';

export type RoomType = 'AC' | 'Non-AC';

export type Room = {
  number: number;
  type: RoomType;
  occupied: boolean;
  activeGuestId: string | null;
  serialNumber: string | null;
  guestName: string | null;
  checkIn: string | null;
  checkOut: string | null;
  manualOccupied?: boolean;
};

export const ROOM_LIST: Room[] = [
  { number: 101, type: 'Non-AC', occupied: false, activeGuestId: null, serialNumber: null, guestName: null, checkIn: null, checkOut: null },
  { number: 102, type: 'Non-AC', occupied: false, activeGuestId: null, serialNumber: null, guestName: null, checkIn: null, checkOut: null },
  { number: 103, type: 'Non-AC', occupied: false, activeGuestId: null, serialNumber: null, guestName: null, checkIn: null, checkOut: null },
  { number: 104, type: 'AC', occupied: false, activeGuestId: null, serialNumber: null, guestName: null, checkIn: null, checkOut: null },
  { number: 105, type: 'AC', occupied: false, activeGuestId: null, serialNumber: null, guestName: null, checkIn: null, checkOut: null },
  { number: 106, type: 'AC', occupied: false, activeGuestId: null, serialNumber: null, guestName: null, checkIn: null, checkOut: null },
  { number: 107, type: 'AC', occupied: false, activeGuestId: null, serialNumber: null, guestName: null, checkIn: null, checkOut: null },
  { number: 108, type: 'Non-AC', occupied: false, activeGuestId: null, serialNumber: null, guestName: null, checkIn: null, checkOut: null },
  { number: 109, type: 'Non-AC', occupied: false, activeGuestId: null, serialNumber: null, guestName: null, checkIn: null, checkOut: null },
  { number: 110, type: 'Non-AC', occupied: false, activeGuestId: null, serialNumber: null, guestName: null, checkIn: null, checkOut: null },
  { number: 111, type: 'AC', occupied: false, activeGuestId: null, serialNumber: null, guestName: null, checkIn: null, checkOut: null }
];

function toLocalDateTime(date: Date): string {
  const offset = date.getTimezoneOffset();

  return new Date(date.getTime() - offset * 60000)
    .toISOString()
    .slice(0, 16);
}

function getIndiaDateKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  })
    .format(new Date())
    .replace(/-/g, '');
}

function getIndiaDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

export async function initializeRooms(): Promise<void> {
  await Promise.all(
    ROOM_LIST.map(async (room) => {
      const roomRef = doc(db, 'rooms', String(room.number));

      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(roomRef);

        if (!snapshot.exists()) {
          transaction.set(roomRef, {
            ...room,
            updatedAt: serverTimestamp()
          });
        }
      });
    })
  );
}

export function subscribeToRooms(
  callback: (rooms: Room[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'rooms'),
    (snapshot) => {
      const rooms = snapshot.docs
        .map((roomDoc) => ({
          ...roomDoc.data(),
          number: Number(roomDoc.id)
        }) as Room)
        .sort((a, b) => a.number - b.number);

      callback(rooms);
    },
    (error) => {
      console.error('Room database error:', error);
      onError?.(error);
    }
  );
}

/*
 * Manual room check-in.
 * Creates:
 * 1. A guest booking record.
 * 2. A CHECK-IN transaction record.
 * 3. An occupied room record.
 *
 * All writes happen atomically.
 */
export async function markRoomOccupied(
  roomNumber: number
): Promise<void> {
  const roomRef = doc(db, 'rooms', String(roomNumber));

  const indiaDateKey = getIndiaDateKey();
  const visitDate = getIndiaDate();

  const counterRef = doc(
    db,
    'counters',
    `guest-${indiaDateKey}`
  );

  const guestRef = doc(collection(db, 'guests'));
  const checkInTransactionRef = doc(collection(db, 'transactions'));

  const now = new Date();
  const checkIn = toLocalDateTime(now);

  const checkOut = toLocalDateTime(
    new Date(now.getTime() + 24 * 60 * 60 * 1000)
  );

  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error('Please log in before occupying a room.');
  }

  await runTransaction(db, async (transaction) => {
    const roomSnapshot = await transaction.get(roomRef);
    const counterSnapshot = await transaction.get(counterRef);

    if (!roomSnapshot.exists()) {
      throw new Error(`Room ${roomNumber} was not found.`);
    }

    if (roomSnapshot.data().occupied) {
      throw new Error(`Room ${roomNumber} is already occupied.`);
    }

    const previousCount = counterSnapshot.exists()
      ? Number(counterSnapshot.data().count || 0)
      : 0;

    const nextCount = previousCount + 1;

    const serialNumber =
      `${indiaDateKey}-${String(nextCount).padStart(3, '0')}`;

    transaction.set(counterRef, {
      count: nextCount,
      date: indiaDateKey,
      updatedAt: serverTimestamp()
    });

    // Guest record for a room-icon check-in.
    transaction.set(guestRef, {
      serialNumber,
      serialDate: indiaDateKey,
      visitDate,

      name: 'Not entered',
      guestName: 'Not entered',
      address: 'Not entered',

      idType: 'Not entered',
      idFrontFileName: '',
      idBackFileName: '',
      idFrontFileId: '',
      idBackFileId: '',

      checkIn,
      checkOut,

      numberOfGuests: 'Not entered',
      roomNumber: String(roomNumber),

      bookingStatus: 'checkedIn',
      manualEntry: true,

      createdAt: serverTimestamp(),
      createdBy: currentUser.uid
    });

    // Separate CHECK-IN transaction.
    transaction.set(checkInTransactionRef, {
      serialNumber,
      guestId: guestRef.id,
      roomNumber: String(roomNumber),
      transactionType: 'CHECK-IN',
      transactionDateTime: checkIn,
      transactionDate: visitDate,

      guestName: 'Not entered',
      address: 'Not entered',
      numberOfGuests: 'Not entered',
      manualEntry: true,

      createdAt: serverTimestamp(),
      createdBy: currentUser.uid
    });

    transaction.update(roomRef, {
      occupied: true,
      manualOccupied: true,
      activeGuestId: guestRef.id,
      serialNumber,
      guestName: 'Not entered',
      checkIn,
      checkOut,
      updatedAt: serverTimestamp()
    });
  });
}

/*
 * Checkout:
 * 1. Creates a separate CHECK-OUT transaction.
 * 2. Updates the original guest record.
 * 3. Makes the room vacant.
 *
 * The original CHECK-IN transaction remains untouched.
 */
export async function confirmRoomCheckout(
  roomNumber: number
): Promise<void> {
  const roomRef = doc(db, 'rooms', String(roomNumber));
  const checkoutTransactionRef = doc(collection(db, 'transactions'));

  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error('Please log in before checking out.');
  }

  const checkoutDateTime = toLocalDateTime(new Date());
  const checkoutDate = getIndiaDate();

  await runTransaction(db, async (transaction) => {
    const roomSnapshot = await transaction.get(roomRef);

    if (!roomSnapshot.exists()) {
      throw new Error(`Room ${roomNumber} was not found.`);
    }

    const roomData = roomSnapshot.data();

    if (!roomData.occupied) {
      throw new Error('This room is already vacant.');
    }

    let guestData: Record<string, any> = {};
    let guestRef: ReturnType<typeof doc> | null = null;

    if (roomData.activeGuestId) {
      guestRef = doc(db, 'guests', roomData.activeGuestId);

      const guestSnapshot = await transaction.get(guestRef);

      if (guestSnapshot.exists()) {
        guestData = guestSnapshot.data();
      }
    }

    const serialNumber =
      roomData.serialNumber ||
      guestData.serialNumber ||
      'Not available';

    // Record the CHECK-OUT event separately.
    transaction.set(checkoutTransactionRef, {
      serialNumber,
      guestId: roomData.activeGuestId || '',
      roomNumber: String(roomNumber),
      transactionType: 'CHECK-OUT',
      transactionDateTime: checkoutDateTime,
      transactionDate: checkoutDate,

      guestName: guestData.name || guestData.guestName || 'Not entered',
      address: guestData.address || 'Not entered',
      numberOfGuests: guestData.numberOfGuests ?? 'Not entered',
      manualEntry: guestData.manualEntry === true,

      createdAt: serverTimestamp(),
      createdBy: currentUser.uid
    });

    // Update the original guest booking.
    if (guestRef && Object.keys(guestData).length > 0) {
      transaction.update(guestRef, {
        bookingStatus: 'checkedOut',
        actualCheckOutAt: serverTimestamp(),
        actualCheckOutDateTime: checkoutDateTime
      });
    }

    // Make the room vacant.
    transaction.update(roomRef, {
      occupied: false,
      manualOccupied: false,
      activeGuestId: null,
      serialNumber: null,
      guestName: null,
      checkIn: null,
      checkOut: null,
      updatedAt: serverTimestamp()
    });
  });
}

export async function getRoom(
  roomNumber: number
): Promise<Room | null> {
  const roomRef = doc(db, 'rooms', String(roomNumber));
  const snapshot = await getDoc(roomRef);

  if (!snapshot.exists()) return null;

  return {
    ...snapshot.data(),
    number: roomNumber
  } as Room;
}
