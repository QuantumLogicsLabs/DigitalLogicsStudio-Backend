const mongoose = require("mongoose");

async function connectDB() {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is required.");
  const connection = await mongoose.connect(process.env.MONGO_URI, {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 15000,
  });
  console.log(`MongoDB connected: ${connection.connection.host}`);
  return connection;
}

const connectDB = async () => {
  if (!process.env.MONGO_URI) {
    console.warn("[db] MONGO_URI is missing. Running without database connection.");
    return;
  }

  try {
    const connection = await mongoose.connect(process.env.MONGO_URI, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 3000,
      socketTimeoutMS: 15000,
    });
    console.log(`MongoDB connected: ${connection.connection.host}`);
    await cleanupStaleUserIndexes();
  } catch (err) {
    console.warn(`[db] MongoDB connection failed (${err.message}). Express server running in offline/API mode.`);
  }
};

module.exports = connectDB;
