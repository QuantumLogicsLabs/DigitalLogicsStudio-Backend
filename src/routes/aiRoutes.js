const express = require("express");
const { requireAiAuth } = require("../ai/middleware/aiAuth");
const { aiChatRateLimiter } = require("../ai/middleware/aiRateLimit");
const { handleChat, handleChatStream } = require("../ai/controllers/chatController");
const { handleGetHint } = require("../ai/controllers/hintController");
const { handleGenerateCircuit } = require("../ai/controllers/generateCircuitController");

const router = express.Router();


/**
 * @swagger
 * tags:
 *   name: AI Chat
 *   description: Endpoints for interacting with the AI assistant
 * components:
 *   schemas:
 *     AiChatRequest:
 *       type: object
 *       required: [message]
 *       properties:
 *         message:
 *           type: string
 *           maxLength: 4000
 *           example: "Explain how a half adder works."
 *         context:
 *           type: object
 *           description: Learner context used to personalise the system prompt.
 *           properties:
 *             name: { type: string }
 *             currentCourse: { type: string, enum: [DLS, COAL] }
 *             currentTopic: { type: string, example: "arithmetic-circuits" }
 *             recentTopics: { type: array, items: { type: string } }
 *             toolsUsed: { type: array, items: { type: string } }
 *             difficulty: { type: string, enum: [beginner, intermediate, advanced] }
 *         history:
 *           type: array
 *           description: Earlier turns of this conversation, oldest first. The server keeps at most the last 12.
 *           items:
 *             type: object
 *             required: [role, content]
 *             properties:
 *               role: { type: string, enum: [user, assistant] }
 *               content: { type: string }
 */

/**
 * @swagger
 * /api/ai/chat:
 *   post:
 *     summary: Send a message to the AI
 *     tags: [AI Chat]
 *     description: Sends a message (plus optional learner context and recent conversation turns) to BoolMentor and returns the full reply. Requires AI authentication.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AiChatRequest'
 *     responses:
 *       200:
 *         description: AI response generated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 reply:
 *                   type: string
 *                 model:
 *                   type: string
 *                 tokensUsed:
 *                   type: integer
 *                   nullable: true
 *                 truncated:
 *                   type: boolean
 *                   description: True when the reply hit the max-token limit and was cut off.
 *       401:
 *         description: Unauthorized (AI auth missing or invalid)
 *       429:
 *         description: Rate limit exceeded
 */
router.post("/chat", requireAiAuth, aiChatRateLimiter, handleChat);

/**
 * @swagger
 * /api/ai/chat/stream:
 *   post:
 *     summary: Stream a message response from the AI
 *     tags: [AI Chat]
 *     description: Same request as /api/ai/chat, but streams the reply as Server-Sent Events — `data: {"token": "..."}` chunks, then `data: {"done": true, "truncated": false}`, or `data: {"error": "..."}` on failure.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [message]
 *             properties:
 *               message:
 *                 type: string
 *                 example: "Explain Boolean algebra."
 *     responses:
 *       200:
 *         description: Stream connection established
 *         content:
 *           text/event-stream:
 *             schema:
 *               type: string
 *       401:
 *         description: Unauthorized (AI auth missing or invalid)
 *       429:
 *         description: Rate limit exceeded
 */
router.post("/chat/stream", requireAiAuth, aiChatRateLimiter, handleChatStream);

/**
 * @swagger
 * /api/ai/hint:
 *   post:
 *     summary: Get non-spoiler hint for a digital logic circuit
 *     tags: [AI Chat]
 *     description: Analyzes problem requirements and current canvas state to generate non-spoiler guidance.
 *     responses:
 *       200:
 *         description: Hint generated successfully
 *       401:
 *         description: Unauthorized
 *       429:
 *         description: Rate limit exceeded
 */
router.post("/hint", requireAiAuth, aiChatRateLimiter, handleGetHint);

/**
 * @swagger
 * /api/ai/generate-circuit:
 *   post:
 *     summary: Generate a complete gate-graph circuit solution by AI
 *     tags: [AI Chat]
 *     description: Converts prompt or problem spec into a visual gate-graph JSON structure.
 *     responses:
 *       200:
 *         description: Circuit generated successfully
 *       401:
 *         description: Unauthorized
 *       429:
 *         description: Rate limit exceeded
 */
router.post("/generate-circuit", requireAiAuth, aiChatRateLimiter, handleGenerateCircuit);

module.exports = router;
