import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

// One proxy hop sits in front of the API. Keep this numeric: `true` would let
// clients choose their own req.ip through X-Forwarded-For.
app.set("trust proxy", 1);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
const corsOriginsEnv = process.env.CORS_ORIGINS;
app.use(
  cors(
    corsOriginsEnv
      ? {
          origin: corsOriginsEnv.split(",").map((o) => o.trim()).filter(Boolean),
          credentials: true,
        }
      : undefined,
  ),
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.text({ type: "text/*", limit: "20mb" }));

app.use("/api", router);

export default app;
