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
let usersCollection;

// Connect to MongoDB
async function connectToMongoDB() {
  try {
    if (!booksCollection || !borrowsCollection || !usersCollection) {
      await client.connect();
      console.log("You successfully connected to MongoDB!");
      const db = client.db("bookNookDB");
      booksCollection = db.collection("books");
      borrowsCollection = db.collection("borrows");
      usersCollection = db.collection("users");
    }
    return { booksCollection, borrowsCollection, usersCollection };
  } catch (err) {
    console.error("MongoDB Connection Error:", err);
    throw err;
  }
}

// Ensure database connection before every request
app.use(async (req, res, next) => {
  try {
    await connectToMongoDB();
    next();
  } catch (error) {
    res.status(500).json({ error: "Database connection failed" });
  }
});

// ---------------- All Routes ----------------

app.get("/", (req, res) => {
  res.send("BookNook Server is running!");
});

// Save or update user on Register / Google Login (Optional)
app.post("/users", async (req, res) => {
  try {
    const user = req.body;
    const existingUser = await usersCollection.findOne({ email: user.email });
    if (existingUser) {
      return res.send({ message: "User already exists", insertedId: null });
    }
    const result = await usersCollection.insertOne({
      ...user,
      role: "member",
      createdAt: new Date(),
    });
    res.status(201).send(result);
  } catch (error) {
    res.status(500).json({ error: "Failed to save user" });
  }
});

// 1. Get all books
app.get("/books", async (req, res) => {
  try {
    const result = await booksCollection.find().toArray();
    res.send(result);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch books" });
  }
});

// 2. Get single book details by ID
app.get("/books/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid book ID" });
    }

    const book = await booksCollection.findOne({ _id: new ObjectId(id) });
    if (!book) {
      return res.status(404).json({ message: "Book not found" });
    }

    res.send(book);
  } catch (error) {
    console.error("Error fetching book details:", error);
    res.status(500).json({ message: "Failed to fetch book details" });
  }
});

// 3. Add a new book
app.post("/books", async (req, res) => {
  try {
    const bookData = req.body;
    const copies = Number(bookData.totalCopies) || 1;

    const newBook = {
      ...bookData,
      totalCopies: copies,
      availableCopies: copies,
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