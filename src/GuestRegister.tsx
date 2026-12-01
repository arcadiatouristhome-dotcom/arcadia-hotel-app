import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';

import {
  collection,
  doc,
  runTransaction,
  serverTimestamp
} from 'firebase/firestore';

import { auth, db } from './firebase';
import { subscribeToRooms } from './roomService';
import type { Room } from './roomService';

import './GuestRegister.css';

const SHEETS_URL =
  'https://script.google.com/macros/s/AKfycbyYfaaWfj0yLjN2leWIGz0rzlP9h5vf4fiIet6iV3uYfMGyYwWGeGOl6xn8rAyudfcMEg/exec';

const DRIVE_URL =
  'https://script.google.com/macros/s/AKfycbyRQaT17K5k6YQzhp6hWL0U3_ZDLC8mp8nV1F6mhFfj9w_tLkoDIQ-G2AYPRW0XSO1sKQ/exec';

const PURPOSE_OPTIONS = [
  'Tourism / Holiday',
  'Business',
  'Work',
  'Family Visit',
  'Medical',
  'Other'
];

type GuestRegisterProps = {
  initialRoomNumber?: string;
  onCheckInSuccess?: () => void;
};

function getIndiaDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function getIndiaDateKey() {
  return getIndiaDate().replace(/-/g, '');
}

function getLocalDateTime() {
  const now = new Date();
  const offset = now.getTimezoneOffset();

  return new Date(now.getTime() - offset * 60000)
    .toISOString()
    .slice(0, 16);
}

function add24Hours(dateTime: string) {
  if (!dateTime) return '';

  const date = new Date(dateTime);
  date.setHours(date.getHours() + 24);

  const offset = date.getTimezoneOffset();

  return new Date(date.getTime() - offset * 60000)
    .toISOString()
    .slice(0, 16);
}

// Google Sheets submission with actual response verification.
function submitToAppsScript(
  url: string,
  payload: Record<string, unknown>
): Promise<void> {
  return new Promise((resolve, reject) => {
    const requestId =
      `arcadia_sheets_${Date.now()}_${Math.random().toString(36).slice(2)}`;

    const frameName = `arcadia_sheets_${requestId}`;

    const iframe = document.createElement('iframe');
    iframe.name = frameName;
    iframe.src = 'about:blank';
    iframe.style.display = 'none';

    const form = document.createElement('form');
    form.method = 'POST';
    form.action = url;
    form.target = frameName;
    form.enctype = 'application/x-www-form-urlencoded';
    form.style.display = 'none';

    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = 'payload';
    input.value = JSON.stringify({
      ...payload,
      requestId
    });

    form.appendChild(input);

    let submitted = false;
    let completed = false;

    function cleanup() {
      window.clearTimeout(timeout);
      window.removeEventListener('message', handleMessage);
      form.remove();
      iframe.remove();
    }

    function handleMessage(event: MessageEvent) {
      const response = event.data;

      if (
        !response ||
        response.type !== 'ARCADIA_SHEETS_RESULT' ||
        response.requestId !== requestId
      ) {
        return;
      }

      if (completed) return;

      completed = true;
      cleanup();

      if (response.success === true) {
        resolve();
      } else {
        reject(
          new Error(
            response.message || 'Google Sheets rejected the guest record.'
          )
        );
      }
    }

    const timeout = window.setTimeout(() => {
      if (completed) return;

      completed = true;
      cleanup();

      reject(
        new Error(
          'Google Sheets did not respond within 60 seconds. Check the Apps Script deployment and execution log.'
        )
      );
    }, 60000);

    window.addEventListener('message', handleMessage);

    iframe.onload = () => {
      if (submitted) return;

      submitted = true;
      document.body.appendChild(form);
      form.submit();
    };

    document.body.appendChild(iframe);
  });
}

// Google Drive upload with response handling.
function submitDriveToAppsScript(
  payload: Record<string, unknown>
): Promise<{
  success: boolean;
  message: string;
  fileName?: string;
  fileUrl?: string;
}> {
  return new Promise((resolve, reject) => {
    const requestId =
      `arcadia_${Date.now()}_${Math.random().toString(36).slice(2)}`;

    const frameName = `arcadia_drive_${requestId}`;

    const iframe = document.createElement('iframe');
    iframe.name = frameName;
    iframe.src = 'about:blank';
    iframe.style.display = 'none';

    const form = document.createElement('form');
    form.method = 'POST';
    form.action = DRIVE_URL;
    form.target = frameName;
    form.enctype = 'application/x-www-form-urlencoded';
    form.style.display = 'none';

    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = 'payload';
    input.value = JSON.stringify({
      ...payload,
      requestId
    });

    form.appendChild(input);

    let submitted = false;
    let completed = false;

    function cleanup() {
      window.clearTimeout(timeout);
      window.removeEventListener('message', handleMessage);
      form.remove();
      iframe.remove();
    }

    function handleMessage(event: MessageEvent) {
      const response = event.data;

      if (
        !response ||
        response.type !== 'ARCADIA_DRIVE_UPLOAD_RESULT' ||
        response.requestId !== requestId
      ) {
        return;
      }

      if (completed) return;

      completed = true;
      cleanup();

      if (response.success === true) {
        resolve({
          success: true,
          message: response.message || 'Document uploaded successfully.',
          fileName: response.fileName,
          fileUrl: response.fileUrl
        });
      } else {
        reject(
          new Error(
            response.message || 'Google Drive upload failed.'
          )
        );
      }
    }

    const timeout = window.setTimeout(() => {
      if (completed) return;

      completed = true;
      cleanup();

      reject(
        new Error(
          'Google Drive did not respond within 60 seconds. Please check the Drive folder before retrying.'
        )
      );
    }, 60000);

    window.addEventListener('message', handleMessage);

    iframe.onload = () => {
      if (submitted) return;

      submitted = true;
      document.body.appendChild(form);
      form.submit();
    };

    document.body.appendChild(iframe);
  });
}

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected file.'));
      }
    };

    reader.onerror = () => {
      reject(new Error('Could not read the selected file.'));
    };

    reader.readAsDataURL(file);
  });
}

// Compress images before uploading. PDFs remain unchanged.
async function compressImageIfNeeded(
  file: File,
  maxWidth = 1600,
  maxHeight = 1600,
  quality = 0.72
): Promise<{ file: File; dataUrl: string }> {
  if (file.type === 'application/pdf') {
    const dataUrl = await readFileAsDataURL(file);
    return { file, dataUrl };
  }

  if (!['image/jpeg', 'image/png'].includes(file.type)) {
    throw new Error('Unsupported file type for compression');
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(url);

      let { width, height } = img;

      if (width > maxWidth || height > maxHeight) {
        const ratio = Math.min(
          maxWidth / width,
          maxHeight / height
        );

        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext('2d');

      if (!ctx) {
        reject(new Error('Canvas not supported'));
        return;
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error('Compression failed'));
            return;
          }

          const compressedFile = new File(
            [blob],
            file.name.replace(/\.(png|jpeg|jpg)$/i, '.jpg'),
            { type: 'image/jpeg' }
          );

          const reader = new FileReader();

          reader.onload = () => {
            resolve({
              file: compressedFile,
              dataUrl: reader.result as string
            });
          };

          reader.onerror = () =>
            reject(new Error('Failed to read compressed file'));

          reader.readAsDataURL(compressedFile);
        },
        'image/jpeg',
        quality
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load image for compression'));
    };

    img.src = url;
  });
}

function validateFile(file: File | null, side: string) {
  if (!file) return;

  const allowedTypes = [
    'image/jpeg',
    'image/png',
    'application/pdf'
  ];

  if (!allowedTypes.includes(file.type)) {
    throw new Error(
      `${side}: Only JPG, PNG and PDF files are allowed.`
    );
  }

  if (file.size === 0) {
    throw new Error(`${side}: The selected file is empty.`);
  }
}

function GuestRegister({
  initialRoomNumber = '',
  onCheckInSuccess
}: GuestRegisterProps) {
  const [visitDate, setVisitDate] = useState(getIndiaDate());
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [purposeOfStay, setPurposeOfStay] = useState(
    'Tourism / Holiday'
  );
  const [idType, setIdType] = useState('Aadhaar Card');

  const [idFront, setIdFront] = useState<File | null>(null);
  const [idBack, setIdBack] = useState<File | null>(null);

  const frontCameraRef = useRef<HTMLInputElement>(null);
  const frontFileRef = useRef<HTMLInputElement>(null);
  const backCameraRef = useRef<HTMLInputElement>(null);
  const backFileRef = useRef<HTMLInputElement>(null);

  const [checkIn, setCheckIn] = useState(getLocalDateTime());
  const [checkOut, setCheckOut] = useState(
    add24Hours(getLocalDateTime())
  );

  const [numberOfGuests, setNumberOfGuests] = useState('1');
  const [roomNumber, setRoomNumber] = useState(initialRoomNumber);

  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] =
    useState<'success' | 'error'>('success');

  useEffect(() => {
    const unsubscribe = subscribeToRooms(
      (updatedRooms) => {
        setRooms(updatedRooms);
        setRoomsLoading(false);
      },
      (error) => {
        console.error('Guest Register room list error:', error);
        setRoomsLoading(false);
        setMessageType('error');
        setMessage('Unable to load available rooms. Please reload.');
      }
    );

    return unsubscribe;
  }, []);

  const availableRooms = rooms.filter(
    (room) => room.status === 'vacant'
  );

  useEffect(() => {
    if (
      initialRoomNumber &&
      availableRooms.some((room) => String(room.number) === initialRoomNumber)
    ) {
      setRoomNumber(initialRoomNumber);
      return;
    }

    const selectedRoomIsAvailable = availableRooms.some(
      (room) => String(room.number) === roomNumber
    );

    if (!selectedRoomIsAvailable) {
      setRoomNumber(
        availableRooms.length > 0
          ? String(availableRooms[0].number)
          : ''
      );
    }
  }, [rooms, roomNumber, initialRoomNumber]);

  function handleCheckInChange(value: string) {
    setCheckIn(value);
    setCheckOut(add24Hours(value));
  }

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    const currentUser = auth.currentUser;

    if (!currentUser) {
      setMessageType('error');
      setMessage('Please log in before registering a guest.');
      return;
    }

    if (!roomNumber) {
      setMessageType('error');
      setMessage('Please select an available room.');
      return;
    }

    if (Number(numberOfGuests) < 1) {
      setMessageType('error');
      setMessage('Number of guests must be at least 1.');
      return;
    }

    if (
      !checkIn ||
      !checkOut ||
      new Date(checkOut) <= new Date(checkIn)
    ) {
      setMessageType('error');
      setMessage('Check-out must be later than check-in.');
      return;
    }

    if (!PURPOSE_OPTIONS.includes(purposeOfStay)) {
      setMessageType('error');
      setMessage('Please select a valid purpose of stay.');
      return;
    }

    try {
      validateFile(idFront, 'Front ID');
      validateFile(idBack, 'Back ID');
    } catch (error) {
      setMessageType('error');
      setMessage(
        error instanceof Error ? error.message : 'Invalid file.'
      );
      return;
    }

    setSaving(true);
    setMessage('');

    let serialNumber = '';

    try {
      const indiaDateKey = getIndiaDateKey();

      const counterRef = doc(
        db,
        'counters',
        `guest-${indiaDateKey}`
      );

      const guestRef = doc(collection(db, 'guests'));
      const roomRef = doc(db, 'rooms', roomNumber);
      const transactionRef = doc(collection(db, 'transactions'));

      serialNumber = await runTransaction(
        db,
        async (transaction) => {
          const counterSnapshot = await transaction.get(counterRef);
          const roomSnapshot = await transaction.get(roomRef);

          if (!roomSnapshot.exists()) {
            throw new Error('The selected room does not exist.');
          }

          const roomData = roomSnapshot.data();
          const currentStatus =
            roomData.status || (roomData.occupied ? 'occupied' : 'vacant');

          if (currentStatus !== 'vacant') {
            throw new Error(
              currentStatus === 'cleaning'
                ? `Room ${roomNumber} needs cleaning before check-in.`
                : `Room ${roomNumber} has just been occupied. Please select another room.`
            );
          }

          const previousCount = counterSnapshot.exists()
            ? Number(counterSnapshot.data().count || 0)
            : 0;

          const nextCount = previousCount + 1;

          const newSerial =
            `${indiaDateKey}-${String(nextCount).padStart(3, '0')}`;

          transaction.set(counterRef, {
            count: nextCount,
            date: indiaDateKey,
            updatedAt: serverTimestamp()
          });

          transaction.set(guestRef, {
            serialNumber: newSerial,
            serialDate: indiaDateKey,
            visitDate,
            name: name.trim(),
            address: address.trim(),
            purposeOfStay,
            idType,
            idFrontFileName: idFront?.name || '',
            idBackFileName: idBack?.name || '',
            idFrontFileId: '',
            idBackFileId: '',
            checkIn,
            checkOut,
            numberOfGuests: Number(numberOfGuests),
            roomNumber,
            bookingStatus: 'checkedIn',
            manualEntry: false,
            createdAt: serverTimestamp(),
            createdBy: currentUser.uid
          });

          transaction.set(transactionRef, {
            serialNumber: newSerial,
            guestId: guestRef.id,
            roomNumber,
            transactionType: 'CHECK-IN',
            transactionDateTime: checkIn,
            transactionDate: visitDate,
            guestName: name.trim(),
            address: address.trim(),
            purposeOfStay,
            numberOfGuests: Number(numberOfGuests),
            manualEntry: false,
            createdAt: serverTimestamp(),
            createdBy: currentUser.uid
          });

          transaction.update(roomRef, {
            status: 'occupied',
            occupied: true,
            manualOccupied: false,
            activeGuestId: guestRef.id,
            serialNumber: newSerial,
            guestName: name.trim(),
            checkIn,
            checkOut,
            updatedAt: serverTimestamp()
          });

          return newSerial;
        }
      );

      const idToken = await currentUser.getIdToken();

      // Google Sheets: wait for the actual Apps Script response.
      const sheetsPayload = {
        idToken,
        serialNumber,
        visitDate,
        name: name.trim(),
        address: address.trim(),
        purposeOfStay,
        idType,
        idDocumentReference: '',
        checkIn,
        checkOut,
        numberOfGuests: Number(numberOfGuests),
        roomNumber
      };

      await submitToAppsScript(SHEETS_URL, sheetsPayload);

      const uploadedReferences: string[] = [];

      async function uploadDocument(
        file: File | null,
        side: 'front' | 'back'
      ) {
        if (!file) return;

        setMessageType('success');
        setMessage('Uploading ID document...');

        const {
          file: uploadFile,
          dataUrl
        } = await compressImageIfNeeded(file);

        console.log(
          `${side} original: ${(file.size / 1024).toFixed(0)} KB → compressed: ${(uploadFile.size / 1024).toFixed(0)} KB`
        );

        const drivePayload = {
          idToken,
          serialNumber,
          guestName: name.trim(),
          side,
          fileName: uploadFile.name,
          mimeType: uploadFile.type,
          base64: dataUrl
        };

        const result = await submitDriveToAppsScript(drivePayload);

        if (!result.success) {
          throw new Error(result.message);
        }

        uploadedReferences.push(side);
      }

      await uploadDocument(idFront, 'front');
      await uploadDocument(idBack, 'back');

      if (uploadedReferences.length > 0) {
        setMessage(
          'Guest saved successfully in Firebase and Google Sheets. ID uploaded successfully to Google Drive.'
        );
      } else {
        setMessage(
          'Guest saved successfully in Firebase and Google Sheets.'
        );
      }

      // Reset form only after successful uploads.
      setName('');
      setAddress('');
      setPurposeOfStay('Tourism / Holiday');
      setIdFront(null);
      setIdBack(null);
      setNumberOfGuests('1');
      setVisitDate(getIndiaDate());

      if (frontCameraRef.current) frontCameraRef.current.value = '';
      if (frontFileRef.current) frontFileRef.current.value = '';
      if (backCameraRef.current) backCameraRef.current.value = '';
      if (backFileRef.current) backFileRef.current.value = '';

      const newCheckIn = getLocalDateTime();
      setCheckIn(newCheckIn);
      setCheckOut(add24Hours(newCheckIn));

      onCheckInSuccess?.();

    } catch (error) {
      console.error('Guest registration error:', error);

      setMessageType('error');

      setMessage(
        serialNumber
          ? `Guest ${serialNumber} was saved in Firebase, but a Sheets or Drive operation failed. Do not register the same guest again until you check the records. Error: ${error instanceof Error ? error.message : 'Unknown error'}`
          : `Could not save guest details. Error: ${error instanceof Error ? error.message : 'Unknown error'}`
      );

    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="guest-register">
      <h2>GUEST REGISTER</h2>

      <p className="guest-subtitle">
        ARCADIA TOURIST HOME
      </p>

      <form onSubmit={handleSubmit}>
        <section className="form-section">
          <h3>Guest Information</h3>

          <label>Date of Visit</label>
          <input
            type="date"
            value={visitDate}
            onChange={(event) => setVisitDate(event.target.value)}
            required
          />

          <label>Guest Name</label>
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Enter guest name"
            required
          />

          <label>Address</label>
          <textarea
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="Enter full address"
            required
          />

          <label>Purpose of Stay</label>
          <select
            value={purposeOfStay}
            onChange={(event) => setPurposeOfStay(event.target.value)}
            required
          >
            {PURPOSE_OPTIONS.map((purpose) => (
              <option key={purpose} value={purpose}>
                {purpose}
              </option>
            ))}
          </select>

          <label>Number of Guests</label>
          <input
            type="number"
            min="1"
            value={numberOfGuests}
            onChange={(event) => setNumberOfGuests(event.target.value)}
            required
          />
        </section>

        <section className="form-section">
          <h3>Identity Details</h3>

          <label>ID Card Type</label>
          <select
            value={idType}
            onChange={(event) => setIdType(event.target.value)}
          >
            <option>Aadhaar Card</option>
            <option>Passport</option>
            <option>Driving Licence</option>
            <option>Voter ID</option>
            <option>Other</option>
          </select>

          <label>ID Card Front</label>

          <div className="id-upload-actions">
            <button
              type="button"
              className="save-guest-button"
              onClick={() => frontCameraRef.current?.click()}
              disabled={saving}
            >
              TAKE PHOTOGRAPH
            </button>

            <button
              type="button"
              className="save-guest-button"
              onClick={() => frontFileRef.current?.click()}
              disabled={saving}
            >
              CHOOSE FILE
            </button>
          </div>

          <input
            ref={frontCameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(event) =>
              setIdFront(event.target.files?.[0] || null)
            }
          />

          <input
            ref={frontFileRef}
            type="file"
            accept="image/jpeg,image/png,application/pdf"
            style={{ display: 'none' }}
            onChange={(event) =>
              setIdFront(event.target.files?.[0] || null)
            }
          />

          {idFront && (
            <p>Front ID selected successfully.</p>
          )}

          <label>ID Card Back</label>

          <div className="id-upload-actions">
            <button
              type="button"
              className="save-guest-button"
              onClick={() => backCameraRef.current?.click()}
              disabled={saving}
            >
              TAKE PHOTOGRAPH
            </button>

            <button
              type="button"
              className="save-guest-button"
              onClick={() => backFileRef.current?.click()}
              disabled={saving}
            >
              CHOOSE FILE
            </button>
          </div>

          <input
            ref={backCameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(event) =>
              setIdBack(event.target.files?.[0] || null)
            }
          />

          <input
            ref={backFileRef}
            type="file"
            accept="image/jpeg,image/png,application/pdf"
            style={{ display: 'none' }}
            onChange={(event) =>
              setIdBack(event.target.files?.[0] || null)
            }
          />

          {idBack && (
            <p>Back ID selected successfully.</p>
          )}
        </section>

        <section className="form-section">
          <h3>Room and Stay Details</h3>

          <label>Available Room Number</label>

          {roomsLoading ? (
            <p>Loading available rooms...</p>
          ) : availableRooms.length === 0 ? (
            <p>
              No vacant rooms are currently available.
              Please check the Room Dashboard.
            </p>
          ) : (
            <select
              value={roomNumber}
              onChange={(event) => setRoomNumber(event.target.value)}
              required
            >
              {availableRooms.map((room) => (
                <option
                  key={room.number}
                  value={String(room.number)}
                >
                  Room {room.number} — {room.type}
                </option>
              ))}
            </select>
          )}

          <label>Check-in Date and Time</label>
          <input
            type="datetime-local"
            value={checkIn}
            onChange={(event) =>
              handleCheckInChange(event.target.value)
            }
            required
          />

          <label>Check-out Date and Time</label>
          <input
            type="datetime-local"
            value={checkOut}
            onChange={(event) => setCheckOut(event.target.value)}
            required
          />
        </section>

        {message && (
          <p className={`register-message ${messageType}`}>
            {message}
          </p>
        )}

        <button
          type="submit"
          className="save-guest-button"
          disabled={
            saving ||
            roomsLoading ||
            availableRooms.length === 0 ||
            !roomNumber
          }
        >
          {saving
            ? 'SAVING / UPLOADING...'
            : 'SAVE GUEST DETAILS'}
        </button>
      </form>
    </main>
  );
}

export default GuestRegister;