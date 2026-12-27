import express from "express";

import { authRouter } from "./routes/auth";
import { productsRouter } from "./routes/products";
import { salesRouter } from "./routes/sales";
import { holdsRouter } from "./routes/reservations";

import { errorHandler } from "./middlewares/errorHandler";

const app = express();

app.use(express.json());

app.get("/health", (req, res) => {
  console.log("Health endpoint");

  return res.json({ status: "ok" });
});

app.use("/api/v1/auth", authRouter);
app.use("/api/v1/products", productsRouter);
app.use("/api/v1/sales", salesRouter);
app.use("/api/v1/reservations", holdsRouter);

app.use(errorHandler);

export default app;
