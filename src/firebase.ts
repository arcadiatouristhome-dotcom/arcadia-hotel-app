import { initializeApp } from 'firebase/app';

import {
  getAuth,
  setPersistence,
  browserLocalPersistence
} from 'firebase/auth';

import { getFirestore } from 'firebase/firestore';

// ARCADIA HOTEL — Firebase Configuration
const firebaseConfig = {
  apiKey: "AIzaSyCoOv0sg9SA8pmxOqKDY5n40yNGbSQ7WGo",
  authDomain: "arcadia-6bb78.firebaseapp.com",
  projectId: "arcadia-6bb78",
  storageBucket: "arcadia-6bb78.firebasestorage.app",
  messagingSenderId: "524573665104",
  appId: "1:524573665104:web:e1b7d8fdd889d78302ee55"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Firebase Authentication
export const auth = getAuth(app);

// Keep the user signed in after refreshing the page
export const authPersistence = setPersistence(
  auth,
  browserLocalPersistence
);

// Firebase Firestore Database
export const db = getFirestore(app);

// Export Firebase app
export default app;