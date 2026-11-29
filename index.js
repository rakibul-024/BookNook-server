import express from "express";
import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";
import cors from "cors";

const app = express();
app.use(cors());
app.use(express.json());

const port = process.env.PORT || 8000;

const client = new MongoClient(process.env.MONGODB_URI);

let booksCollection;
let borrowsCollection;

// database connect
async function connectToMongoDB() {
  try {
    if (!booksCollection || !borrowsCollection) {
      await client.connect();
      console.log("You successfully connected to MongoDB!");
      const db = client.db("bookNookDB");
      booksCollection = db.collection("books");
      borrowsCollection = db.collection("borrows");
    }
    return { booksCollection, borrowsCollection };
  } catch (err) {
    console.error("MongoDB Connection Error:", err);
    throw err;
  }
}

// মিডলওয়্যার: প্রতিটি রিকোয়েস্টের আগে ডাটাবেস কানেকশন নিশ্চিত করে
app.use(async (req, res, next) => {
  try {
    await connectToMongoDB();
    next();
  } catch (error) {
    res.status(500).json({ error: "Database connection failed" });
  }
});

// ---------------- All Route here ----------------

app.get("/", (req, res) => {
  res.send("BookNook Server is running!");
});

app.get("/books", async (req, res) => {
  const result = await booksCollection.find().toArray();
  res.send(result);
});

// 1. Add a New Book 

app.post("/books", async (req, res) => {
  try {
    const bookData = req.body;

    const newBook = {
      ...bookData,
      totalCopies: Number(bookData.totalCopies) || 1,
      createdAt: new Date(),
    };

    const result = await booksCollection.insertOne(newBook);
    res.status(201).send(result);
  } catch (error) {
    console.error("Error adding book:", error);
    res.status(500).json({ error: "Failed to add book" });
  }
});


app.listen(port, () => {
  console.log(`BookNook server listening on port ${port}`);
});