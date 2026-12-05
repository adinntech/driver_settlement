import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/AppError.js";
import { config } from "../config/index.js";
import { sendResponse } from "../utils/sendResponse.js";

export const notFound = (req: Request, _res: Response, next: NextFunction) => {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
};

// Client errors raised by express.json() (body-parser), by `type`. Their messages and `body` can hold what the client sent,
// so they are answered with a fixed message and never logged.
const PARSER_ERRORS = new Map<unknown, { status: number; message: string }>([
  ["entity.parse.failed", { status: 400, message: "Invalid request body" }],
  ["request.aborted", { status: 400, message: "Invalid request body" }],
  ["request.size.invalid", { status: 400, message: "Invalid request body" }],
  ["entity.too.large", { status: 413, message: "Request is too large" }],
  ["parameters.too.many", { status: 413, message: "Request is too large" }],
  ["charset.unsupported", { status: 415, message: "Unsupported request format" }],
  ["encoding.unsupported", { status: 415, message: "Unsupported request format" }],
]);

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const errorHandler = (err: Error, _req: Request, res: Response, _next: NextFunction) => {
  const { type, status, body } = err as Error & { type?: unknown; status?: unknown; body?: unknown };
  const parserError = PARSER_ERRORS.get(type);
  if (parserError && parserError.status === status) {
    res.status(parserError.status).json(sendResponse(false, parserError.message, null));
    return;
  }
  const statusCode = err instanceof AppError ? err.statusCode : 500;
  // an error carrying a request body is logged by name only: the object, message and stack may all quote it
  if (statusCode >= 500) console.error(body === undefined ? err : `${err.name} on a request body (details withheld)`);
  const message =
    statusCode >= 500 && config.env === "production" ? "Internal server error" : err.message;
  res.status(statusCode).json(sendResponse(false, message, null));
};
