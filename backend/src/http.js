import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { AppError } from './errors.js';

export const SESSION_COOKIE = 'approvalchain_session';

export const text = (max, min = 1) => z.string().trim().min(min).max(max);
export const objectId = z.string().refine((value) => ObjectId.isValid(value) && value.length === 24, 'is not a valid id');

export function readCookie(req, name) {
  const pair = (req.headers.cookie ?? '').split('; ').find((p) => p.startsWith(`${name}=`));
  return pair?.slice(name.length + 1);
}

/** Middleware: signed in, password up to date, and holding one of `roles` if any are given. */
export const requireUser = ({ sessions }, roles = [], { allowStalePassword = false } = {}) => async (req, _res, next) => {
  const token = readCookie(req, SESSION_COOKIE);
  const user = await sessions.resolve(token);
  if (!user) throw new AppError(401, 'signed_out', 'Sign in to continue.');
  if (user.mustChangePassword && !allowStalePassword) throw new AppError(403, 'password_change_required', 'Choose a new password first.');
  if (roles.length && !roles.includes(user.role)) throw new AppError(403, 'forbidden', 'Your role does not have access to this.');
  req.user = user;
  req.sessionToken = token;
  next();
};

/** Express 5 parses ids for us only as strings; reject malformed ones before they reach the database. */
export function checkId(req, _res, next, value) {
  if (!objectId.safeParse(value).success) throw new AppError(404, 'not_found', 'Not found.');
  next();
}
