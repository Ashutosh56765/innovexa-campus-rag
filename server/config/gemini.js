const { GoogleGenAI } = require('@google/genai');
const { env } = require('./env');
const AppError = require('../utils/AppError');

let clientInstance = null;

/**
 * Lazily initializes and returns the shared GoogleGenAI singleton client.
 * Fails safely when GEMINI_API_KEY is missing without exposing secrets.
 */
function getGeminiClient() {
  if (clientInstance) {
    return clientInstance;
  }

  const apiKey = typeof env.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';
  if (!apiKey) {
    throw new AppError(
      500,
      'GEMINI_CONFIGURATION_ERROR',
      'Gemini API service is not configured.'
    );
  }

  clientInstance = new GoogleGenAI({ apiKey });
  return clientInstance;
}

const modelsTarget = {};

const modelsProxy = new Proxy(modelsTarget, {
  get(target, prop, receiver) {
    if (Object.prototype.hasOwnProperty.call(target, prop)) {
      return Reflect.get(target, prop, receiver);
    }
    const client = getGeminiClient();
    const value = Reflect.get(client.models, prop, client.models);
    return typeof value === 'function' ? value.bind(client.models) : value;
  },
  set(target, prop, value, receiver) {
    return Reflect.set(target, prop, value, receiver);
  },
  deleteProperty(target, prop) {
    return Reflect.deleteProperty(target, prop);
  },
});

/**
 * Shared lazy GoogleGenAI client proxy for Gemini embeddings, token counting, and RAG.
 */
const genAI = new Proxy(
  { models: modelsProxy },
  {
    get(target, prop, receiver) {
      if (Object.prototype.hasOwnProperty.call(target, prop)) {
        return Reflect.get(target, prop, receiver);
      }
      const client = getGeminiClient();
      const value = Reflect.get(client, prop, client);
      return typeof value === 'function' ? value.bind(client) : value;
    },
  }
);

module.exports = {
  genAI,
  getGeminiClient,
};
