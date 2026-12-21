import mongoose from 'mongoose';
import { env } from './env.js';

let listenersBound = false;

export async function connectDatabase() {
  if (!env.mongoUri) {
    console.warn('MongoDB URI not configured. Starting API in showcase mode.');
    return false;
  }

  if (!listenersBound) {
    listenersBound = true;
    mongoose.connection.on('error', (err) => {
      console.error('MongoDB runtime error:', err?.message || String(err));
    });
    mongoose.connection.on('disconnected', () => {
      if (env.nodeEnv !== 'test') {
        console.warn('MongoDB disconnected.');
      }
    });
  }

  try {
    await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 3500 });
    console.log(`MongoDB connected: ${mongoose.connection.host}`);
    return true;
  } catch (error) {
    console.warn(`MongoDB unavailable — showcase mode enabled (${error.message}).`);
    return false;
  }
}

export const databaseReady = () => mongoose.connection.readyState === 1;
