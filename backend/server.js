const express = require("express");
const mongoose = require("mongoose");

const app = express();
app.use(express.json());

const Todo = mongoose.model("Todo", { text: String });

app.get("/api/health", (req, res) => res.json({ status: "ok" }));

app.get("/api/todos", async (req, res) => {
  res.json(await Todo.find());
});

app.post("/api/todos", async (req, res) => {
  const todo = await Todo.create({ text: req.body.text });
  res.status(201).json(todo);
});

const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017/merndb";

mongoose
  .connect(MONGO_URI)
  .then(() => {
    app.listen(PORT, "0.0.0.0", () => console.log(`API running on port ${PORT}`));
  })
  .catch((err) => {
    console.error("Mongo connection failed:", err.message);
    process.exit(1);
  });
