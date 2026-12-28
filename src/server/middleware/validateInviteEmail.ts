/**
 * ============================================================
 * FILE: src/server/middleware/validateInviteEmail.ts
 * PURPOSE:
 *   Linear-time, length-bounded email validation helper and Express
 *   middleware for tenant invitation requests.
 *
 * RESPONSIBILITIES:
 *   - Reject invite email addresses longer than 254 characters before
 *     running any structural checks
 *   - Validate email structure deterministically without backtracking
 *     regular expressions
 *   - Emit HTTP 400 with code INVALID_EMAIL on invalid payloads
 *
 * ARCHITECTURE ROLE:
 *   Request validation middleware mounted on POST /api/tenants/invites
 *   in server.ts.
 *
 * KEY ELEMENTS:
 *   - MAX_INVITE_EMAIL_LENGTH (254)
 *   - isValidInviteEmail()
 *   - validateInviteEmail (Express RequestHandler)
 *
 * DEPENDENCIES:
 *   - express (type-only)
 * ============================================================
 */

import type express from 'express';

export const MAX_INVITE_EMAIL_LENGTH = 254;

const HAS_WHITESPACE_RE = /\s/;

/**
 * Validates a trimmed, lowercased invite email address in linear time.
 * Rejects inputs exceeding 254 characters, whitespace, consecutive dots,
 * and malformed local/domain segments without backtracking regexes.
 */
export function isValidInviteEmail(emailRaw: string): boolean {
  if (!emailRaw || emailRaw.length > MAX_INVITE_EMAIL_LENGTH) {
    return false;
  }
  if (HAS_WHITESPACE_RE.test(emailRaw)) {
    return false;
  }

  const atIndex = emailRaw.indexOf('@');
  if (atIndex <= 0 || atIndex !== emailRaw.lastIndexOf('@')) {
    return false;
  }

  const local = emailRaw.slice(0, atIndex);
  const domain = emailRaw.slice(atIndex + 1);
  if (!local || !domain || local.includes('..') || domain.includes('..')) {
    return false;
  }
  if (local.startsWith('.') || local.endsWith('.')) {
    return false;
  }

  const domainLabels = domain.split('.');
  if (domainLabels.length < 2) {
    return false;
  }

  return domainLabels.every((label) => label.length > 0);
}

/**
 * Express middleware enforcing length-bounded, linear-time invite email validation.
 */
export const validateInviteEmail: express.RequestHandler = (req, res, next) => {
  const emailRaw = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!isValidInviteEmail(emailRaw)) {
    res.status(400).json({ error: 'A valid email address is required.', code: 'INVALID_EMAIL' });
    return;
  }
  next();
};
