const { createHttpError } = require("../utils/httpError");
const BoardComment = require("../models/BoardComment");
const User = require("../models/User");

// A board shows at most the latest 200 comments.
const MAX_LISTED_COMMENTS = 200;
// Avatars are stored as data URLs of up to ~7MB and repeat on every comment
// by that author, so a single board could reach tens of megabytes. Photos
// above this size are left out of comment lists (the UI shows initials).
const MAX_INLINE_AVATAR_CHARS = 256 * 1024;

function readBoardKey(value) {
  const boardKey = typeof value === "string" ? value.trim() : "";
  if (!boardKey || boardKey.length > 200) {
    throw createHttpError(400, "A valid board key is required.");
  }
  return boardKey;
}

function readCommentText(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw createHttpError(400, "Comment text cannot be empty.");
  if (text.length > 2000) throw createHttpError(400, "Comment text is too long.");
  return text;
}

function inlineAvatar(avatarUrl) {
  return typeof avatarUrl === "string" && avatarUrl.length <= MAX_INLINE_AVATAR_CHARS ? avatarUrl : null;
}

function sanitizeComment(doc, userId) {
  const author = doc.authorId || {};
  return {
    id: doc._id,
    boardKey: doc.boardKey,
    text: doc.text,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    author: {
      id: author._id,
      name: author.name || "Student",
      avatarUrl: inlineAvatar(author.avatarUrl),
    },
    isOwner: String(author._id) === String(userId),
  };
}

async function listBoardComments(req, res, next) {
  try {
    const boardKey = readBoardKey(req.query.boardKey);

    // Joined in the database so oversized avatars are dropped there, instead
    // of loading every author's full photo into memory first.
    const comments = await BoardComment.aggregate([
      { $match: { boardKey } },
      { $sort: { createdAt: -1 } },
      { $limit: MAX_LISTED_COMMENTS },
      { $sort: { createdAt: 1 } },
      {
        $lookup: {
          from: User.collection.collectionName,
          localField: "authorId",
          foreignField: "_id",
          as: "author",
          pipeline: [
            {
              $project: {
                name: 1,
                avatarUrl: {
                  $cond: [
                    { $lte: [{ $strLenBytes: { $ifNull: ["$avatarUrl", ""] } }, MAX_INLINE_AVATAR_CHARS] },
                    "$avatarUrl",
                    null,
                  ],
                },
              },
            },
          ],
        },
      },
      { $set: { authorId: { $ifNull: [{ $first: "$author" }, { _id: "$authorId" }] } } },
      { $project: { author: 0 } },
    ]);

    res.json({ success: true, comments: comments.map((comment) => sanitizeComment(comment, req.user._id)) });
  } catch (error) {
    next(error);
  }
}

async function createBoardComment(req, res, next) {
  try {
    const boardKey = readBoardKey(req.body?.boardKey);
    const text = readCommentText(req.body?.text);
    const comment = await BoardComment.create({ boardKey, text, authorId: req.user._id });
    await comment.populate("authorId", "name avatarUrl");

    res.status(201).json({ success: true, comment: sanitizeComment(comment, req.user._id) });
  } catch (error) {
    next(error);
  }
}

async function updateBoardComment(req, res, next) {
  try {
    const text = readCommentText(req.body?.text);
    const comment = await BoardComment.findOne({ _id: req.params.id, authorId: req.user._id });
    if (!comment) throw createHttpError(404, "Comment not found or not owned by you.");

    comment.text = text;
    await comment.save();
    await comment.populate("authorId", "name avatarUrl");

    res.json({ success: true, comment: sanitizeComment(comment, req.user._id) });
  } catch (error) {
    next(error);
  }
}

async function deleteBoardComment(req, res, next) {
  try {
    const comment = await BoardComment.findOneAndDelete({ _id: req.params.id, authorId: req.user._id });
    if (!comment) throw createHttpError(404, "Comment not found or not owned by you.");
    res.json({ success: true, message: "Comment deleted." });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  listBoardComments,
  createBoardComment,
  updateBoardComment,
  deleteBoardComment,
};
