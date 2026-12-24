import { Suspense, useEffect } from "react";
import { AppearanceProvider } from "./appearance.js";
import { AuthProvider, useAuth } from "./auth.js";
import { PageError } from "./components/PageError.js";
import { downloadToken, SharedDownload } from "./components/ServerFiles.js";
import { Shell } from "./components/Shell.js";
import { Button } from "./components/ui.js";
import { hostedAppUrl, signInAppSlug } from "./lib/hosted-apps.js";
import { lazyPage } from "./lib/lazy-page.js";
import { sharedToken } from "./lib/share.js";
import { LoginPage } from "./pages/Login.js";
import { useRoute } from "./router.js";

const OnboardingPage = lazyPage(async () => (await import("./pages/Onboarding.js")).OnboardingPage);
const SharedChatPage = lazyPage(async () => (await import("./pages/SharedChat.js")).SharedChatPage);
const WelcomePage = lazyPage(async () => (await import("./pages/Welcome.js")).WelcomePage);

function Connecting() {
  return (
    <div className="grid min-h-dvh place-items-center text-sm text-slate-500">Connecting…</div>
  );
}

function Gate() {
  const { loading, error, user, setupRequired, onboarding, refresh } = useAuth();
  // File and chat links can open before sign-in.
  useRoute();
  const file = downloadToken(window.location.hash);
  if (file) return <SharedDownload token={file} />;
  const shared = sharedToken(window.location.hash);
  if (shared) return <SharedChatPage token={shared} />;
  if (loading) return <Connecting />;
  if (error && !user) {
    return (
      <div className="grid min-h-dvh place-items-center p-4">
        <div className="max-w-sm space-y-3 text-center">
          <p className="font-medium">Cannot reach the Shipmate server.</p>
          <p className="text-sm text-slate-500">{error}</p>
          <Button variant="primary" onClick={() => void refresh()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
  // First launch: the owner account, then the guide until the owner finishes or skips it.
  if (setupRequired || (user?.role === "owner" && onboarding?.pending)) return <OnboardingPage />;
  if (!user) return <LoginPage />;
  // Signed in from a members-only app's link: back to the app.
  const app = signInAppSlug(window.location.hash);
  if (app) return <OpenApp slug={app} />;
  if (user.welcomePending) return <WelcomePage />;
  return <Shell />;
}

function OpenApp({ slug }: { slug: string }) {
  const url = hostedAppUrl(slug);
  useEffect(() => {
    window.location.replace(url);
  }, [url]);
  return (
    <div className="grid min-h-dvh place-items-center text-sm text-slate-500">
      <a href={url} className="underline">
        Opening the app…
      </a>
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AppearanceProvider>
        <PageError>
          <Suspense fallback={<Connecting />}>
            <Gate />
          </Suspense>
        </PageError>
      </AppearanceProvider>
    </AuthProvider>
  );
}
