
const mongoose = require('mongoose');
const { env } = require('./env');

const READY_STATE_LABELS = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

let listenersRegistered = false;
let connectionPromise = null;
let disconnectionPromise = null;

function sanitizeDbErrorMessage(message) {
  const normalized = String(message || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/mongodb(\+srv)?:\/\/[^\s]+/gi, '[REDACTED_MONGO_URI]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(
      /(["']?(?:password|secret|token|api[_-]?key)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\S+)/gi,
      '$1[REDACTED]'
    )
    .trim();

  return normalized || 'Unknown database error';
}

function registerConnectionListeners() {
  if (listenersRegistered) {
    return;
  }

  mongoose.connection.on('connected', () => {
    if (env.NODE_ENV !== 'test') {
      console.info(`[DB] Connected to MongoDB Atlas database "${env.MONGODB_DB_NAME}".`);
    }
  });

  mongoose.connection.on('error', (err) => {
    console.error(`[DB] MongoDB connection error: ${sanitizeDbErrorMessage(err?.message)}`);
  });

  mongoose.connection.on('disconnected', () => {
    if (env.NODE_ENV !== 'test') {
      console.warn('[DB] Disconnected from MongoDB Atlas.');
    }
  });

  listenersRegistered = true;
}

function waitForExternalDisconnect() {
  return new Promise((resolve) => {
    const onDone = () => {
      mongoose.connection.off('disconnected', onDone);
      mongoose.connection.off('close', onDone);
      resolve();
    };

    mongoose.connection.once('disconnected', onDone);
    mongoose.connection.once('close', onDone);

    if (mongoose.connection.readyState !== 3) {
      onDone();
    }
  });
}

/**
 * Connects to MongoDB Atlas using validated environment configuration.
 * Coordinates with ongoing connections and disconnections across all Mongoose readyStates (0-3).
 */
function connectDB() {
  if (!env.MONGODB_URI) {
    return Promise.reject(new Error('MONGODB_URI is required to connect to MongoDB Atlas.'));
  }

  registerConnectionListeners();

  if (mongoose.connection.readyState === 1 && !disconnectionPromise) {
    return Promise.resolve(mongoose.connection);
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  connectionPromise = (async () => {
    if (disconnectionPromise) {
      try {
        await disconnectionPromise;
      } catch {
        // Proceed with a fresh connection attempt if a prior disconnect failed
      }
    }

    let state = mongoose.connection.readyState;

    if (state === 1) {
      return mongoose.connection;
    }

    if (state === 2) {
      try {
        await mongoose.connection.asPromise();
        return mongoose.connection;
      } catch (err) {
        throw new Error(sanitizeDbErrorMessage(err?.message));
      }
    }

    if (state === 3) {
      await waitForExternalDisconnect();
      state = mongoose.connection.readyState;
      if (state === 1) {
        return mongoose.connection;
      }
    }

    try {
      await mongoose.connect(env.MONGODB_URI, {
        dbName: env.MONGODB_DB_NAME,
        serverSelectionTimeoutMS: 5000,
      });
      return mongoose.connection;
    } catch (err) {
      throw new Error(sanitizeDbErrorMessage(err?.message));
    }
  })().finally(() => {
    connectionPromise = null;
  });

  return connectionPromise;
}

/**
 * Gracefully closes the active MongoDB Atlas connection.
 * Prevents duplicate concurrent disconnects and coordinates with in-flight connections.
 */
function disconnectDB() {
  if (disconnectionPromise) {
    return disconnectionPromise;
  }

  disconnectionPromise = (async () => {
    if (connectionPromise) {
      try {
        await connectionPromise;
      } catch {
        // Ignore failed in-flight connection during shutdown
      }
    }

    const { readyState } = mongoose.connection;

    if (readyState === 3) {
      await waitForExternalDisconnect();
    } else if (readyState !== 0) {
      try {
        await mongoose.disconnect();
      } catch (err) {
        throw new Error(sanitizeDbErrorMessage(err?.message));
      }
    }
  })().finally(() => {
    disconnectionPromise = null;
  });

  return disconnectionPromise;
}

/**
 * Returns current connection readiness for health checks.
 */
function getDatabaseStatus() {
  const readyState = mongoose.connection.readyState;
  return {
    connected: readyState === 1,
    state: READY_STATE_LABELS[readyState] || 'unknown',
  };
}

module.exports = {
  connectDB,
  disconnectDB,
  getDatabaseStatus,
};
