'use strict';

const { getRagConfig } = require('./config');
const { getDocumentChunkModel } = require('./dependencies');
const { RagError, RAG_ERROR_CODES } = require('./errors');
const {
  validateAuthorizationContext,
  validateFilters,
} = require('./validation');

/**
 * Resolves the Mongoose/BSON ObjectId constructor from the DocumentChunk model when available.
 *
 * @param {object} DocumentChunk - Mongoose model or mock.
 * @returns {Function | null} ObjectId constructor if available.
 */
function resolveObjectIdConstructor(DocumentChunk) {
  const fromModel = DocumentChunk?.base?.Types?.ObjectId;
  if (typeof fromModel === 'function') {
    return fromModel;
  }

  try {
    // Only used if mongoose is already installed in the shared server workspace.
    const mongoose = require('mongoose');
    if (typeof mongoose?.Types?.ObjectId === 'function') {
      return mongoose.Types.ObjectId;
    }
  } catch {
    // Fallback to string identifiers when mongoose is not present (e.g. unit tests).
  }

  return null;
}

/**
 * Casts a normalized 24-hex ObjectId string to an ObjectId instance when supported.
 *
 * @param {string} id - Normalized 24-hex identifier.
 * @param {Function | null} ObjectIdCtor - ObjectId constructor if available.
 * @returns {unknown} ObjectId instance or string fallback.
 */
function toDatabaseId(id, ObjectIdCtor) {
  if (typeof ObjectIdCtor === 'function') {
    return new ObjectIdCtor(id);
  }
  return id;
}

/**
 * Builds the MongoDB Atlas `$vectorSearch` pre-filter enforcing strict ownership isolation.
 * All roles (student, staff, admin) can access only `official` documents and their own `personal` documents.
 *
 * @param {string} ownerId - Validated owner ObjectId string.
 * @param {object} filters - Validated optional narrowing filters.
 * @param {Function | null} [ObjectIdCtor=null] - ObjectId constructor for database casting.
 * @returns {object} MongoDB `$vectorSearch.filter` object.
 */
function buildVectorSearchFilter(ownerId, filters = {}, ObjectIdCtor = null) {
  const ownerDbId = toDatabaseId(ownerId, ObjectIdCtor);

  let authorizationClause;
  if (filters.documentType === 'official') {
    authorizationClause = { documentType: { $eq: 'official' } };
  } else if (filters.documentType === 'personal') {
    authorizationClause = {
      $and: [
        { documentType: { $eq: 'personal' } },
        { ownerId: { $eq: ownerDbId } },
      ],
    };
  } else {
    authorizationClause = {
      $or: [
        { documentType: { $eq: 'official' } },
        {
          $and: [
            { documentType: { $eq: 'personal' } },
            { ownerId: { $eq: ownerDbId } },
          ],
        },
      ],
    };
  }

  const clauses = [authorizationClause];

  if (filters.category) {
    clauses.push({ category: { $eq: filters.category } });
  }

  if (Array.isArray(filters.documentIds) && filters.documentIds.length > 0) {
    const dbDocIds = filters.documentIds.map((id) => toDatabaseId(id, ObjectIdCtor));
    clauses.push({ documentId: { $in: dbDocIds } });
  }

  return clauses.length === 1 ? clauses[0] : { $and: clauses };
}

/**
 * Normalizes a chunk's ID value to a lowercase string for defense-in-depth comparison.
 *
 * @param {unknown} value - Raw ID value.
 * @returns {string | null} Normalized ID string or null.
 */
function idToComparableString(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    return value.trim().toLowerCase();
  }
  if (typeof value === 'object' && typeof value.toHexString === 'function') {
    return String(value.toHexString()).trim().toLowerCase();
  }
  if (typeof value === 'object' && typeof value.toString === 'function') {
    return String(value.toString()).trim().toLowerCase();
  }
  return null;
}

/**
 * Defense-in-depth check ensuring a retrieved chunk satisfies ownership and filter constraints.
 *
 * @param {object} chunk - Chunk returned by MongoDB aggregation.
 * @param {string} ownerId - Normalized requesting user ID.
 * @param {object} filters - Validated narrowing filters.
 * @returns {boolean} True when chunk is authorized and usable.
 */
function isAuthorizedChunk(chunk, ownerId, filters) {
  if (!chunk || typeof chunk !== 'object') {
    return false;
  }

  if (typeof chunk.content !== 'string' || !chunk.content.trim()) {
    return false;
  }

  if (!chunk.documentId || typeof chunk.documentName !== 'string' || !chunk.documentName.trim()) {
    return false;
  }

  const docType = chunk.documentType;
  if (docType !== 'official' && docType !== 'personal') {
    return false;
  }

  if (docType === 'personal') {
    const chunkOwnerId = idToComparableString(chunk.ownerId);
    if (!chunkOwnerId || chunkOwnerId !== ownerId) {
      return false;
    }
  }

  if (filters.documentType && docType !== filters.documentType) {
    return false;
  }

  if (filters.category && chunk.category !== filters.category) {
    return false;
  }

  if (Array.isArray(filters.documentIds) && filters.documentIds.length > 0) {
    const docId = idToComparableString(chunk.documentId);
    if (!docId || !filters.documentIds.includes(docId)) {
      return false;
    }
  }

  return true;
}

/**
 * Retrieves authorized document chunks via MongoDB Atlas `$vectorSearch`.
 *
 * @param {object} params - Retrieval parameters.
 * @param {number[]} params.queryVector - Validated query embedding vector.
 * @param {string} params.ownerId - Requesting user ID.
 * @param {string} params.role - Requesting user role.
 * @param {object} [params.filters] - Optional narrowing filters.
 * @param {object} [options] - Optional config or dependency overrides.
 * @returns {Promise<Array<object>>} Authorized matching chunks with similarity scores.
 */
async function retrieveAuthorizedChunks(
  { queryVector, ownerId, role, filters },
  options = {}
) {
  if (!Array.isArray(queryVector) || queryVector.length === 0) {
    throw new RagError(
      RAG_ERROR_CODES.VALIDATION_ERROR,
      'A valid query embedding vector is required for retrieval.',
      { statusCode: 400 }
    );
  }

  const auth = validateAuthorizationContext(ownerId, role);
  const validatedFilters = validateFilters(filters);

  const config = getRagConfig(options.config, {
    requireGenerationModel: false,
    requireVectorIndex: true,
  });

  if (
    config.embeddingDimensions !== null &&
    queryVector.length !== config.embeddingDimensions
  ) {
    throw new RagError(
      RAG_ERROR_CODES.RETRIEVAL_ERROR,
      `Query vector dimensions (${queryVector.length}) do not match configured dimensions (${config.embeddingDimensions}).`,
      { statusCode: 500 }
    );
  }

  const DocumentChunk = getDocumentChunkModel(options.dependencies);
  const ObjectIdCtor = resolveObjectIdConstructor(DocumentChunk);
  const preFilter = buildVectorSearchFilter(
    auth.ownerId,
    validatedFilters,
    ObjectIdCtor
  );

  const pipeline = [
    {
      $vectorSearch: {
        index: config.vectorIndexName,
        path: config.vectorField,
        queryVector,
        numCandidates: config.numCandidates,
        limit: config.topK,
        filter: preFilter,
      },
    },
    {
      $project: {
        _id: 1,
        documentId: 1,
        documentName: 1,
        documentType: 1,
        ownerId: 1,
        category: 1,
        pageNumber: 1,
        sectionTitle: 1,
        chunkIndex: 1,
        content: 1,
        score: { $meta: 'vectorSearchScore' },
      },
    },
  ];

  let results;
  try {
    results = await DocumentChunk.aggregate(pipeline);
  } catch (err) {
    if (err instanceof RagError) {
      throw err;
    }
    throw new RagError(
      RAG_ERROR_CODES.RETRIEVAL_ERROR,
      'Vector search retrieval failed.',
      { statusCode: 502, cause: err }
    );
  }

  if (!Array.isArray(results)) {
    throw new RagError(
      RAG_ERROR_CODES.RETRIEVAL_ERROR,
      'Vector search returned an unexpected non-array result.',
      { statusCode: 502 }
    );
  }

  return results.filter((chunk) =>
    isAuthorizedChunk(chunk, auth.ownerId, validatedFilters)
  );
}

module.exports = {
  buildVectorSearchFilter,
  isAuthorizedChunk,
  retrieveAuthorizedChunks,
};
