import express from "express";
import "dotenv/config";
import cors from "cors";
import { MongoClient, ObjectId } from "mongodb";
import { createRemoteJWKSet, jwtVerify } from "jose";

const app = express();
const port = process.env.PORT || 8000;
const clientUrl = process.env.CLIENT_URL;

if (!process.env.MONGODB_URI || !clientUrl) {
  throw new Error("MONGODB_URI and CLIENT_URL are required.");
}

app.use(cors({ origin: clientUrl }));
app.use(express.json());

const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();

const db = client.db("bookNookDB");
const books = db.collection("books");
const borrows = db.collection("borrows");
const JWKS = createRemoteJWKSet(new URL("/api/auth/jwks", clientUrl));

await borrows.createIndex(
  { bookId: 1, borrowerEmail: 1 },
  { unique: true, partialFilterExpression: { status: "borrowed" } },
);
await books.updateMany(
  { availableCopies: { $exists: false }, totalCopies: { $type: "number" } },
  [{ $set: { availableCopies: "$totalCopies" } }],
);

const route = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};

// JWT authentication starts here: extract and verify the Bearer token on protected routes.
const verifyToken = route(async (req, res, next) => {
  const match = req.headers.authorization?.match(/^Bearer\s+(.+)$/i);
  if (!match) fail(401, "Unauthorized.");

  let payload;
  try {
    ({ payload } = await jwtVerify(match[1], JWKS));
  } catch {
    fail(401, "Invalid or expired token.");
  }

  const claims =
    payload.user && typeof payload.user === "object" ? payload.user : payload;
  const id = payload.sub || claims.id;
  const email = claims.email;

  if (typeof id !== "string" || typeof email !== "string") {
    fail(401, "Invalid authentication token.");
  }

  req.user = {
    id,
    email,
    name: typeof claims.name === "string" ? claims.name : email,
  };
  next();
});

const optionalEmailAuth = (req, res, next) =>
  Object.prototype.hasOwnProperty.call(req.query, "email")
    ? verifyToken(req, res, next)
    : next();

const categories = ["Fiction", "Science", "History", "Kids", "Others"];
const validImage = (value) => {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};
const validBook = (b) =>
  b &&
  typeof b.title === "string" && b.title.trim() &&
  typeof b.author === "string" && b.author.trim() &&
  categories.includes(b.category) &&
  typeof b.description === "string" && b.description.trim() &&
  validImage(b.image);

app.get("/", (req, res) => res.send("BookNook Server is running!"));

// 1. GET /books
app.get("/books", optionalEmailAuth, route(async (req, res) => {
  let query = {};
  if (Object.prototype.hasOwnProperty.call(req.query, "email")) {
    if (req.query.email !== req.user.email) fail(403, "Forbidden.");
    query = { userEmail: req.user.email };
  }

  let cursor = books.find(query).sort({ createdAt: -1 });
  if (req.query.limit !== undefined) {
    const limit = Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1) fail(400, "Invalid limit.");
    cursor = cursor.limit(Math.min(limit, 100));
  }
  res.json(await cursor.toArray());
}));

// 2. GET /books/:id
app.get("/books/:id", verifyToken, route(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) fail(400, "Invalid book ID.");
  const book = await books.findOne({ _id: new ObjectId(req.params.id) });
  if (!book) fail(404, "Book not found.");
  res.json(book);
}));

// 3. POST /books
app.post("/books", verifyToken, route(async (req, res) => {
  const b = req.body;
  const totalCopies = Number(b.totalCopies);
  if (!validBook(b) || !Number.isSafeInteger(totalCopies) || totalCopies < 1) {
    fail(400, "Invalid book details.");
  }

  const book = {
    title: b.title.trim(),
    author: b.author.trim(),
    category: b.category,
    language: b.language || "",
    image: b.image,
    description: b.description.trim(),
    totalCopies,
    availableCopies: totalCopies,
    userId: req.user.id,
    userName: req.user.name,
    userEmail: req.user.email,
    createdAt: new Date(),
  };

  const result = await books.insertOne(book);
  res.status(201).json({ _id: result.insertedId, ...book });
}));

// 4. PATCH /books/:id
app.patch("/books/:id", verifyToken, route(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) fail(400, "Invalid book ID.");
  const b = req.body;
  const totalCopies = Number(b.totalCopies);
  if (!validBook(b) || !Number.isSafeInteger(totalCopies) || totalCopies < 1) {
    fail(400, "Invalid book details.");
  }

  const filter = { _id: new ObjectId(req.params.id), userEmail: req.user.email };
  const old = await books.findOne(filter);
  if (!old) fail(404, "Book not found.");

  const oldTotal = Number(old.totalCopies) || 1;
  const available = Number(old.availableCopies ?? oldTotal);
  const borrowed = Math.max(oldTotal - available, 0);
  if (totalCopies < borrowed) fail(409, "Some copies are currently borrowed.");

  await books.updateOne(filter, { $set: {
    title: b.title.trim(),
    author: b.author.trim(),
    category: b.category,
    language: b.language || "",
    image: b.image,
    description: b.description.trim(),
    totalCopies,
    availableCopies: totalCopies - borrowed,
  } });
  res.json(await books.findOne(filter));
}));

// 5. DELETE /books/:id
app.delete("/books/:id", verifyToken, route(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) fail(400, "Invalid book ID.");
  const id = req.params.id;
  const book = await books.findOne({
    _id: new ObjectId(id), userEmail: req.user.email,
  });
  if (!book) fail(404, "Book not found.");
  if (await borrows.findOne({ bookId: id, status: "borrowed" })) {
    fail(409, "Cannot delete a book while it is borrowed.");
  }
  await books.deleteOne({ _id: book._id });
  res.json({ message: "Book deleted." });
}));

// 6. POST /borrows
app.post("/borrows", verifyToken, route(async (req, res) => {
  const { bookId, returnDate } = req.body;
  if (!ObjectId.isValid(bookId)) fail(400, "Invalid book ID.");
  if (typeof returnDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(returnDate)) {
    fail(400, "Invalid return date.");
  }

  const due = new Date(`${returnDate}T00:00:00.000Z`);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const maxDue = new Date(today);
  maxDue.setUTCDate(maxDue.getUTCDate() + 14);
  if (Number.isNaN(due.getTime()) || due < today || due > maxDue) {
    fail(400, "Return date must be within 14 days.");
  }

  const id = new ObjectId(bookId);
  const book = await books.findOne({ _id: id });
  if (!book) fail(404, "Book not found.");
  if (await borrows.findOne({
    bookId, borrowerEmail: req.user.email, status: "borrowed",
  })) fail(409, "You have already borrowed this book.");

  const stock = await books.updateOne(
    { _id: id, availableCopies: { $gt: 0 } },
    { $inc: { availableCopies: -1 } },
  );
  if (!stock.matchedCount) fail(409, "Not Available.");

  const borrow = {
    bookId,
    bookTitle: book.title,
    bookImage: book.image,
    author: book.author,
    category: book.category,
    borrowerName: req.user.name,
    borrowerEmail: req.user.email,
    userId: req.user.id,
    borrowedAt: new Date(),
    returnDate: due,
    status: "borrowed",
  };

  try {
    const result = await borrows.insertOne(borrow);
    res.status(201).json({ _id: result.insertedId, ...borrow });
  } catch (error) {
    await books.updateOne({ _id: id }, { $inc: { availableCopies: 1 } });
    if (error.code === 11000) fail(409, "You have already borrowed this book.");
    throw error;
  }
}));

// 7. GET /borrows
app.get("/borrows", verifyToken, route(async (req, res) => {
  if (req.query.email !== req.user.email) fail(403, "Forbidden.");
  res.json(await borrows.find({
    borrowerEmail: req.user.email,
    status: "borrowed",
  }).sort({ borrowedAt: -1 }).toArray());
}));

// 8. DELETE /borrows/:id
app.delete("/borrows/:id", verifyToken, route(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) fail(400, "Invalid borrow ID.");
  const filter = {
    _id: new ObjectId(req.params.id),
    borrowerEmail: req.user.email,
    status: "borrowed",
  };
  const borrow = await borrows.findOne(filter);
  if (!borrow) fail(404, "Borrow record not found.");

  const result = await borrows.updateOne(filter, {
    $set: { status: "returned", returnedAt: new Date() },
  });
  if (!result.matchedCount) fail(409, "Book already returned.");

  await books.updateOne(
    { _id: new ObjectId(borrow.bookId) },
    { $inc: { availableCopies: 1 } },
  );
  res.json({ message: "Book returned." });
}));

app.use((error, req, res, next) => {
  if (!error.status) console.error(error);
  res.status(error.status || 500).json({
    message: error.status ? error.message : "Server error.",
  });
});

app.listen(port, () => console.log(`BookNook server listening on ${port}`));