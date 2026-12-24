import {
  ColorTheme,
  freshOnboarding,
  type LoginResponse,
  type MeResponse,
  MobileNavigation,
  parseUserPreferences,
  type SignInLook,
  ThemeMode,
  ToolCallDisplay,
} from "@shipmate/core";
import { users } from "@shipmate/db";
import { asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError, hashPassword, toUserDto, verifyPassword } from "../auth.js";
import { LoginLimiter, waitWords } from "../login-limit.js";
import type { Services } from "../services.js";
import { ONBOARDING_KEY, onboardingState } from "./onboarding.js";

const Email = z.string().trim().toLowerCase().email();
const Password = z.string().min(8, "passwords need at least 8 characters").max(200);

export async function authRoutes(app: FastifyInstance, s: Services) {
  const limiter = new LoginLimiter();

  const setupRequired = async () => {
    const [row] = await s.db.select({ n: sql<number>`count(*)::int` }).from(users);
    return (row?.n ?? 0) === 0;
  };

  /** The first owner's colors, wording style and custom theme, for signed-out pages. */
  const signInLook = async (): Promise<SignInLook | undefined> => {
    const [owner] = await s.db
      .select()
      .from(users)
      .where(eq(users.role, "owner"))
      .orderBy(asc(users.createdAt))
      .limit(1);
    if (!owner) return undefined;
    const prefs = parseUserPreferences(owner.preferences);
    const theme = await s.themes.activeFor(owner);
    return {
      colorTheme: prefs.colorTheme,
      style: prefs.style,
      customTheme: theme && prefs.customTheme ? { id: prefs.customTheme, theme } : null,
    };
  };

  app.get("/api/auth/me", async (req): Promise<MeResponse> => {
    const user = await s.sessions.user(req);
    const look = user ? undefined : await signInLook();
    return {
      user: user ? toUserDto(user) : null,
      setupRequired: await setupRequired(),
      ...(user?.role === "owner" ? { onboarding: await onboardingState(s) } : {}),
      ...(look ? { signInLook: look } : {}),
    };
  });

  /** First run: create the owner account. Only works while there are no users. */
  app.post("/api/setup", async (req, reply) => {
    const body = z
      .object({
        email: Email,
        displayName: z.string().trim().min(1).max(80),
        password: Password,
        captainName: z.string().trim().min(1).max(60).optional(),
      })
      .parse(req.body);
    if (!(await setupRequired())) throw new HttpError(409, "setup is already done");
    const [user] = await s.db
      .insert(users)
      .values({
        email: body.email,
        displayName: body.displayName,
        passwordHash: await hashPassword(body.password),
        role: "owner",
      })
      .returning();
    if (!user) throw new Error("insert failed");
    // The web app walks the owner through the rest of first launch from here.
    await s.settings.setJson(ONBOARDING_KEY, freshOnboarding());
    if (body.captainName && body.captainName !== "Captain") {
      await s.settings.set({ captainName: body.captainName });
      await s.crew.renameCaptain(body.captainName);
    }
    await s.sessions.start(reply, user.id);
    return { user: toUserDto(user) };
  });

  app.post("/api/auth/login", async (req, reply): Promise<LoginResponse> => {
    const body = z
      .object({ email: Email, password: z.string(), code: z.string().trim().max(40).optional() })
      .parse(req.body);
    // One at a time per address, so tries sent together are each counted before the next.
    const user = await limiter.inTurn(req.ip, async () => {
      // Checked before the password, so waiting cannot be skipped by guessing right.
      const wait = limiter.waitSeconds(body.email, req.ip);
      if (wait > 0) {
        reply.header("retry-after", String(wait));
        throw new HttpError(429, `Too many wrong tries. Wait ${waitWords(wait)} and try again.`);
      }
      const [found] = await s.db.select().from(users).where(eq(users.email, body.email)).limit(1);
      if (!found || !(await verifyPassword(found.passwordHash, body.password))) {
        limiter.failed(body.email, req.ip);
        if (limiter.waitSeconds(body.email, req.ip) > 0) {
          await s.audit
            .record({
              userId: found?.id ?? null,
              crewMemberId: null,
              action: "auth.login_blocked",
              summary: `Sign-in paused for ${body.email} after too many wrong passwords`,
              decision: null,
              detail: { address: req.ip },
            })
            .catch(() => {});
        }
        throw new HttpError(401, "Wrong email or password.");
      }
      if (s.twoStep.required(found)) {
        // The password was right; the page now asks for the code and sends all three.
        if (!body.code) return null;
        // A wrong code counts like a wrong password, so codes cannot be guessed either.
        if (!(await s.twoStep.check(found, body.code))) {
          limiter.failed(body.email, req.ip);
          throw new HttpError(401, "That code is not right.");
        }
      }
      limiter.succeeded(body.email, req.ip);
      return found;
    });
    if (!user) return { needsCode: true };
    await s.sessions.start(reply, user.id);
    return { user: toUserDto(user) };
  });

  /** Appearance settings (and the welcome being seen) belong to the signed-in user; anyone can change their own. */
  app.patch("/api/auth/preferences", async (req) => {
    const body = z
      .object({
        mobileNavigation: MobileNavigation.optional(),
        toolCallDisplay: ToolCallDisplay.optional(),
        themeMode: ThemeMode.optional(),
        colorTheme: ColorTheme.optional(),
        customTheme: z.string().uuid().nullable().optional(),
        style: z.enum(["plain", "nautical"]).optional(),
        appsInBackground: z.boolean().optional(),
        appsOpenThemselves: z.boolean().optional(),
        welcome: z.literal("done").optional(),
      })
      .strict()
      .parse(req.body);
    const { welcome, ...appearance } = body;
    if (appearance.customTheme && !(await s.themes.exists(appearance.customTheme))) {
      throw new HttpError(404, "that theme was deleted");
    }
    // Keep keys beside the appearance ones (the pending welcome) unless this request closes them.
    const stored = req.user.preferences;
    const raw = stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {};
    const preferences = {
      ...raw,
      ...parseUserPreferences(raw),
      ...appearance,
      ...(welcome ? { welcome } : {}),
    };
    const [user] = await s.db
      .update(users)
      .set({ preferences })
      .where(eq(users.id, req.user.id))
      .returning();
    if (!user) throw new HttpError(404, "user not found");
    return { user: toUserDto(user) };
  });

  // ---------- sign-in codes ----------

  app.post("/api/auth/two-step/setup", async (req) => s.twoStep.setup(req.user));

  app.post("/api/auth/two-step/enable", async (req) => {
    const body = z
      .object({ code: z.string().trim().min(1).max(40), password: z.string().max(200) })
      .parse(req.body);
    const backupCodes = await s.twoStep.enable(req.user, body.code, body.password);
    // Codes now guard sign-in, so devices signed in before they did are signed out.
    await s.sessions.endOthers(req.user.id, s.sessions.currentId(req));
    await s.audit.record({
      userId: req.user.id,
      crewMemberId: null,
      action: "auth.two_step_on",
      summary: "Turned sign-in codes on",
      decision: null,
    });
    return { backupCodes };
  });

  app.post("/api/auth/two-step/disable", async (req) => {
    const { code } = z.object({ code: z.string().trim().min(1).max(40) }).parse(req.body);
    if (!req.user.totpEnabledAt) return { ok: true };
    // While the rescue switch is set, the person signed in without a code and has none to give.
    if (!s.twoStep.required(req.user)) {
      await s.twoStep.clear(req.user.id);
      return { ok: true };
    }
    const wait = limiter.waitSeconds(req.user.email, req.ip);
    if (wait > 0) {
      throw new HttpError(429, `Too many wrong tries. Wait ${waitWords(wait)} and try again.`);
    }
    if (!(await s.twoStep.check(req.user, code))) {
      limiter.failed(req.user.email, req.ip);
      throw new HttpError(400, "That code is not right.");
    }
    await s.twoStep.clear(req.user.id);
    await s.audit.record({
      userId: req.user.id,
      crewMemberId: null,
      action: "auth.two_step_off",
      summary: "Turned sign-in codes off",
      decision: null,
    });
    return { ok: true };
  });

  app.get("/api/auth/sessions", async (req) => ({
    sessions: await s.sessions.list(req.user.id, s.sessions.currentId(req)),
  }));

  app.post("/api/auth/sessions/end-others", async (req) => ({
    ended: await s.sessions.endOthers(req.user.id, s.sessions.currentId(req)),
  }));

  app.delete<{ Params: { id: string } }>("/api/auth/sessions/:id", async (req) => {
    if (!(await s.sessions.endOne(req.user.id, req.params.id))) {
      throw new HttpError(404, "that device is already signed out");
    }
    return { ok: true };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    await s.sessions.end(req, reply);
    return { ok: true };
  });
}
