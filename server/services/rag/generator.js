'use strict';

const { getRagConfig } = require('./config');
const { getGeminiClient } = require('./dependencies');
const { validateRagInput } = require('./validation');
const { embedQuery, executeWithRetry } = require('./embeddings');
const { retrieveAuthorizedChunks } = require('./retrieval');
const { prepareContext } = require('./context');
const { buildRctcoPrompt } = require('./prompt');
const { buildCitationsFromSources } = require('./citations');
const { RagError, RAG_ERROR_CODES } = require('./errors');

const INSUFFICIENT_INFORMATION_ANSWER =
  'The available documents do not contain enough information to answer this question.';

/**
 * Extracts text content from either `@google/genai` or `@google/generative-ai` responses.
 *
 * @param {unknown} response - Raw Gemini SDK generation response.
 * @returns {string} Extracted response text.
 */
function extractGeneratedText(response) {
  if (typeof response?.text === 'string') {
    return response.text;
  }

  if (typeof response?.response?.text === 'function') {
    return response.response.text();
  }

  const parts =
    response?.candidates?.[0]?.content?.parts ??
    response?.response?.candidates?.[0]?.content?.parts;

  if (Array.isArray(parts)) {
    const joined = parts
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('');
    if (joined) {
      return joined;
    }
  }

  throw new RagError(
    RAG_ERROR_CODES.GENERATION_ERROR,
    'Gemini generation response did not contain text output.',
    { statusCode: 502 }
  );
}

/**
 * Parses the structured JSON payload produced by the RCTCO generation prompt.
 *
 * @param {string} rawText - Raw model output text.
 * @returns {{ sufficient: boolean, answer: string, usedSources: number[] }} Parsed generation payload.
 */
function parseStructuredGenerationOutput(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new RagError(
      RAG_ERROR_CODES.GENERATION_ERROR,
      'Gemini returned an empty generation response.',
      { statusCode: 502 }
    );
  }

  let candidate = rawText.trim();
  const fenceMatch = candidate.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    candidate = fenceMatch[1].trim();
  }

  let parsed;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    const startIdx = candidate.indexOf('{');
    const endIdx = candidate.lastIndexOf('}');
    if (startIdx !== -1 && endIdx > startIdx) {
      try {
        parsed = JSON.parse(candidate.slice(startIdx, endIdx + 1));
      } catch (innerErr) {
        throw new RagError(
          RAG_ERROR_CODES.GENERATION_ERROR,
          'Gemini generation output was not valid structured JSON.',
          { statusCode: 502, cause: innerErr }
        );
      }
    } else {
      throw new RagError(
        RAG_ERROR_CODES.GENERATION_ERROR,
        'Gemini generation output was not valid structured JSON.',
        { statusCode: 502 }
      );
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RagError(
      RAG_ERROR_CODES.GENERATION_ERROR,
      'Gemini generation output had an unexpected JSON structure.',
      { statusCode: 502 }
    );
  }

  const sufficient = parsed.sufficient === true;
  const answer = typeof parsed.answer === 'string' ? parsed.answer.trim() : '';
  const usedSources = Array.isArray(parsed.usedSources)
    ? parsed.usedSources.filter((idx) => Number.isInteger(idx))
    : [];

  return {
    sufficient,
    answer,
    usedSources,
  };
}

/**
 * Calls the shared Gemini client using the configured generation model.
 * Forwards AbortSignal when supported by the underlying Gemini SDK.
 *
 * @param {object} genAI - Shared Gemini client.
 * @param {string} modelName - Configured generation model ID.
 * @param {string} systemInstruction - RCTCO system instruction.
 * @param {string} userPrompt - Delimited untrusted document context + question.
 * @param {AbortSignal} signal - Cancellation signal for timeout control.
 * @returns {Promise<unknown>} Raw Gemini SDK response.
 */
async function callGeminiGenerate(genAI, modelName, systemInstruction, userPrompt, signal) {
  if (genAI.models && typeof genAI.models.generateContent === 'function') {
    return genAI.models.generateContent({
      model: modelName,
      contents: userPrompt,
      config: {
        systemInstruction,
        temperature: 0.1,
        responseMimeType: 'application/json',
        abortSignal: signal,
      },
    });
  }

  if (typeof genAI.getGenerativeModel === 'function') {
    const model = genAI.getGenerativeModel({
      model: modelName,
      systemInstruction,
    });
    return model.generateContent(
      {
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      },
      { signal }
    );
  }

  throw new RagError(
    RAG_ERROR_CODES.CONFIGURATION_ERROR,
    'Shared Gemini client does not support content generation.',
    { statusCode: 500 }
  );
}

/**
 * Returns the canonical insufficient-information response contract.
 *
 * @returns {{ answer: string, grounded: false, citations: [] }} Fallback response.
 */
function buildInsufficientInformationResponse() {
  return {
    answer: INSUFFICIENT_INFORMATION_ANSWER,
    grounded: false,
    citations: [],
  };
}

/**
 * Generates a grounded answer with verified citations from authorized MongoDB chunks.
 *
 * @param {object} params - Query and authorization parameters.
 * @param {string} params.question - User's natural-language question.
 * @param {string | object} params.ownerId - Authenticated requesting user's ID.
 * @param {'student' | 'staff' | 'admin'} params.role - Authenticated requesting user's role.
 * @param {object} [params.filters] - Optional narrowing filters (`documentType`, `category`, `documentIds`).
 * @param {object} [options] - Optional internal config or dependency overrides for testing.
 * @returns {Promise<{ answer: string, grounded: boolean, citations: Array<object> }>} Grounded RAG response.
 */
async function generateGroundedAnswer(
  { question, ownerId, role, filters } = {},
  options = {}
) {
  const validated = validateRagInput({ question, ownerId, role, filters });
  const config = getRagConfig(options.config, {
    requireGenerationModel: true,
    requireVectorIndex: true,
  });

  const queryVector = await embedQuery(validated.question, {
    config,
    dependencies: options.dependencies,
  });

  const retrievedChunks = await retrieveAuthorizedChunks(
    {
      queryVector,
      ownerId: validated.ownerId,
      role: validated.role,
      filters: validated.filters,
    },
    {
      config,
      dependencies: options.dependencies,
    }
  );

  const { selectedChunks, contextText } = prepareContext(retrievedChunks, config);
  if (selectedChunks.length === 0 || !contextText) {
    return buildInsufficientInformationResponse();
  }

  const genAI = getGeminiClient(options.dependencies);
  const { systemInstruction, userPrompt } = buildRctcoPrompt(
    validated.question,
    contextText
  );

  const rawResponse = await executeWithRetry(
    (signal) =>
      callGeminiGenerate(
        genAI,
        config.generationModel,
        systemInstruction,
        userPrompt,
        signal
      ),
    config.maxRetries,
    config.requestTimeoutMs,
    'generation'
  );

  const rawText = extractGeneratedText(rawResponse);
  const parsed = parseStructuredGenerationOutput(rawText);

  if (!parsed.sufficient || !parsed.answer) {
    return buildInsufficientInformationResponse();
  }

  const citations = buildCitationsFromSources(parsed.usedSources, selectedChunks);
  if (citations.length === 0) {
    // Fail closed if the answer cannot be verified against retrieved source metadata.
    return buildInsufficientInformationResponse();
  }

  return {
    answer: parsed.answer,
    grounded: true,
    citations,
  };
}

module.exports = {
  INSUFFICIENT_INFORMATION_ANSWER,
  buildInsufficientInformationResponse,
  parseStructuredGenerationOutput,
  generateGroundedAnswer,
};
