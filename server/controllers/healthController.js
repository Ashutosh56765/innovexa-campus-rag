const { getDatabaseStatus } = require('../config/db');

/**
 * GET /api/health
 * Verifies API availability and MongoDB Atlas connection readiness.
 */
function getHealth(req, res) {
  const dbStatus = getDatabaseStatus();
  const isHealthy = dbStatus.connected;

  return res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? 'ok' : 'degraded',
    database: dbStatus.state,
    timestamp: new Date().toISOString(),
  });
}

module.exports = {
  getHealth,
};
