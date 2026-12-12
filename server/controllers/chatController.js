const mongoose = require('mongoose');
const User = require('../models/User');
const AppError = require('../utils/AppError');
const { mapRagError } = require('../utils/ragErrorMapper');

const RAG_CANDIDATE_MODULES = ['../services/rag', '../services/rag/ragService'];

function resolveGenerateGroundedAnswer() {
  for (const modulePath of RAG_CANDIDATE_MODULES) {
    let resolvedPath;
    try {
      resolvedPath = require.resolve(modulePath);
    } catch (err) {
      if (err && err.code === 'MODULE_NOT_FOUND') {
        continue;
      }
      throw err;
    }

    const ragModule = require(resolvedPath);
    if (ragModule && typeof ragModule.generateGroundedAnswer === 'function') {
      return ragModule.generateGroundedAnswer;
    }
  }

  return null;
}

function normalizeCitation(citation) {
  if (!citation || typeof citation !== 'object') {
    throw new AppError(502, 'INVALID_RAG_RESPONSE', 'RAG service returned an invalid citation.');
  }

  return {
    documentId: citation.documentId ? String(citation.documentId) : null,
    documentName: typeof citation.documentName === 'string' ? citation.documentName : '',
    documentType: typeof citation.documentType === 'string' ? citation.documentType : '',
    pageNumber: citation.pageNumber === undefined ? null : citation.pageNumber,
    sectionTitle:
      typeof citation.sectionTitle === 'string' && citation.sectionTitle.trim()
        ? citation.sectionTitle.trim()
        : 'General',
    snippet: typeof citation.snippet === 'string' ? citation.snippet : '',
  };
}

/**
 * POST /api/chat
 * Validates input and user identity, then delegates grounded Q&A synthesis
 * to Member 4's RAG service with server-assigned ownership scope.
 */
async function askHelpdeskQuestion(req, res, next) {
  try {
    if (
      !req.user ||
      !mongoose.isValidObjectId(req.user.id) ||
      !User.ROLES.includes(req.user.role)
    ) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required.'));
    }

    const generateGroundedAnswer = resolveGenerateGroundedAnswer();
    if (!generateGroundedAnswer) {
      return next(
        new AppError(
          503,
          'RAG_SERVICE_UNAVAILABLE',
          'AI helpdesk retrieval service is not available.'
        )
      );
    }

    const { question, filters = {} } = req.body;
    const normalizedFilters = {};

    if (filters.documentType) {
      normalizedFilters.documentType = filters.documentType;
    }
    if (filters.category) {
      normalizedFilters.category = filters.category;
    }
    if (Array.isArray(filters.documentIds) && filters.documentIds.length > 0) {
      normalizedFilters.documentIds = filters.documentIds;
    }

    const result = await generateGroundedAnswer({
      question,
      ownerId: String(req.user.id),
      role: req.user.role,
      filters: normalizedFilters,
    });

    if (
      !result ||
      typeof result.answer !== 'string' ||
      typeof result.grounded !== 'boolean' ||
      !Array.isArray(result.citations)
    ) {
      return next(
        new AppError(502, 'INVALID_RAG_RESPONSE', 'AI helpdesk service returned an invalid response.')
      );
    }

    const citations = result.grounded ? result.citations.map(normalizeCitation) : [];

    return res.status(200).json({
      success: true,
      message: 'Helpdesk response generated successfully.',
      data: {
        answer: result.answer,
        grounded: result.grounded,
        citations,
      },
    });
  } catch (err) {
    return next(mapRagError(err));
  }
}

module.exports = {
  askHelpdeskQuestion,
};
