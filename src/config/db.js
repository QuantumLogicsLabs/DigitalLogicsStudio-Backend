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
module.exports = connectDB;
