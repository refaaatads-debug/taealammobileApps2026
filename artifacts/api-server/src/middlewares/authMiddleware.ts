import type { AuthUser } from "@workspace/api-zod";
import type { NextFunction, Request, Response } from "express";
import { getSupabaseUser, readBearerToken, toAuthUser } from "../lib/supabaseAuth";

declare global {
  namespace Express {
    interface User extends AuthUser {}
    interface Request {
      isAuthenticated(): this is AuthedRequest;
      user?: User;
    }
    interface AuthedRequest {
      user: User;
    }
  }
}

// Only Supabase bearer tokens identify a user. The old Replit OIDC session
// cookie path was removed; a request without a valid bearer is anonymous.
export async function authMiddleware(req: Request, _res: Response, next: NextFunction): Promise<void> {
  req.isAuthenticated = function (this: Request) {
    return this.user != null;
  } as Request["isAuthenticated"];

  const supabaseToken = readBearerToken(req.get("authorization"));
  if (supabaseToken) {
    const supabaseUser = await getSupabaseUser(supabaseToken);
    if (supabaseUser) req.user = toAuthUser(supabaseUser);
  }
  next();
}
