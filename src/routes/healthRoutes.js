const express = require("express");
const mongoose = require("mongoose");

const router = express.Router();
const DB_STATES = ["disconnected", "connected", "connecting", "disconnecting"];

/**
 * @swagger
 * tags:
 *   name: Health
 *   description: API health check
 */

/**
 * @swagger
 * /api/health:
 *   get:
 *     summary: Health check
 *     tags: [Health]
 *     description: Returns 200 if the API server is running.
 *     responses:
 *       200:
 *         description: API is healthy
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     environment:
 *                       type: string
 *                       example: development
 */
router.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "API is healthy",
    environment: process.env.NODE_ENV || "development",
    database: DB_STATES[mongoose.connection.readyState] || "unknown",
    ai: {
      groqConfigured: Boolean(process.env.GROQ_API_KEY),
      pineconeConfigured: Boolean(process.env.PINECONE_API_KEY),
    },
  });
});

router.get("/ready", (req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ success: ready, database: DB_STATES[mongoose.connection.readyState] || "unknown" });
});
module.exports = router;
