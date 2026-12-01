import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import cookieParser from "cookie-parser";
import { authMiddleware } from "./middlewares/authMiddleware";

const app: Express = express();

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
const DEFAULT_ALLOWED_ORIGINS = [
  "https://ajyalalmaerifa.com",
  "https://www.ajyalalmaerifa.com",
  "https://app.ajyalalmaerifa.com",
  "https://api.ajyalalmaerifa.com",
];
const allowedOrigins = new Set(
  (process.env.CORS_ALLOWED_ORIGINS?.split(",").map((value) => value.trim()).filter(Boolean) ?? DEFAULT_ALLOWED_ORIGINS),
);
// Browsers only: native app requests send no Origin header and are not affected.
// Auth is a Bearer token, so cookies are not needed (credentials stay off).
app.use(
  cors({
    credentials: false,
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (allowedOrigins.has(origin)) return callback(null, true);
      if (process.env.NODE_ENV !== "production" && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
  }),
);
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(authMiddleware);

app.use("/api", router);

export default app;
