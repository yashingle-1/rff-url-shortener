import dotenv from "dotenv";
import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
dotenv.config();

const app = express();
import { db } from "./db/knex";
import { links, redirects } from "./links";

//middleware
app.use(cors());
app.use(express.json());

app.get("/health", async (_req, res) => {
  try {
    await db("short_links").select("disabled_at").limit(0).timeout(1000, { cancel: true });
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});

// Root endpoint - Returns a simple hello world message and default client port
app.get("/", async (_req, res) => {
  res.json({ hello: "world", "client-default-port": 3000 });
});

// GET /examples - Fetches all records from the example_foreign_table
app.get("/examples", async (_req, res) => {
  const docs = await db("example_foreign_table").select("*");
  res.json({ docs });
});

// POST /examples - Creates a new record with auth method and name, returns the created document
app.post("/examples", async (req, res) => {
  const { authMethod, name } = req.body;
  const [doc] = await db("example_foreign_table")
    .insert({
      authMethod,
      name,
    })
    .returning("*");
  res.json({ doc });
});

app.use("/api/links", links);
app.use(redirects);

const handleError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) return next(error);

  const type = typeof error === "object" && error !== null && "type" in error ? error.type : undefined;
  if (type === "entity.parse.failed") {
    res.status(400).json({ error: "Send a valid JSON request." });
    return;
  }
  if (type === "entity.too.large") {
    res.status(413).json({ error: "The request is too large." });
    return;
  }

  console.error("The API could not complete a request.");
  res.status(500).json({ error: "The link service is having trouble. Please try again." });
};
app.use(handleError);

const PORT = process.env.PORT || 8000;
app.listen(PORT, () => {
  console.log(`server has started on port ${PORT}`);
});
