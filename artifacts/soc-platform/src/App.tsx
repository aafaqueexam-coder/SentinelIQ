import { useEffect, useRef } from "react";
import { ClerkProvider, SignIn, SignOutButton, SignUp, Show, useClerk } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { dark } from '@clerk/themes';
import { Switch, Route, useLocation, Router as WouterRouter, Redirect } from 'wouter';
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useGetCurrentUser } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { hasChosenOrganization, openOrganization } from "@/lib/organization";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";

import NotFound from "@/pages/not-found";
import Layout from "@/components/layout";
import Dashboard from "@/pages/dashboard";
import Alerts from "@/pages/alerts";
import AlertDetails from "@/pages/alert-details";
import Incidents from "@/pages/incidents";
import Vulnerabilities from "@/pages/vulnerabilities";
import Agents from "@/pages/agents";
import Mitre from "@/pages/mitre";
import Compliance from "@/pages/compliance";
import Reports from "@/pages/reports";
import ReportDetails from "@/pages/report-details";
import AiAssistant from "@/pages/ai-assistant";
import RuleTuning from "@/pages/rule-tuning";
import ActivityLog from "@/pages/activity-log";
import Settings from "@/pages/settings";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}

if (!clerkPubKey) {
  throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY in .env file');
}

const clerkAppearance = {
  theme: dark,
  cssLayerName: "clerk",
  variables: {
    colorPrimary: "hsl(190 90% 50%)",
    colorBackground: "hsl(220 20% 8%)",
    colorInput: "hsl(220 20% 15%)",
    colorNeutral: "hsl(220 20% 12%)",
    fontFamily: "'Inter', sans-serif",
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox: "bg-card rounded-2xl w-[440px] max-w-full overflow-hidden border border-border",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none",
    footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
  },
};

function SignInPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4">
      <SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} />
    </div>
  );
}

function SignUpPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4">
      <SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} />
    </div>
  );
}

function HomeRedirect() {
  return (
    <>
      <Show when="signed-in">
        <Redirect to="/dashboard" />
      </Show>
      <Show when="signed-out">
        <Redirect to="/sign-in" />
      </Show>
    </>
  );
}

/** Shows a message instead of empty pages when the signed-in person was never invited. */
function RequireAccess({ children }: { children: React.ReactNode }) {
  const { error, isLoading } = useGetCurrentUser();
  if (isLoading) return null;
  if ((error as { status?: number } | null)?.status === 404 && hasChosenOrganization()) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-background px-4 text-center">
        <h1 className="text-xl font-semibold">This organization no longer exists</h1>
        <Button onClick={() => openOrganization(null)}>Go to your own organization</Button>
      </div>
    );
  }
  if ((error as { status?: number } | null)?.status === 403) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-background px-4 text-center">
        <h1 className="text-xl font-semibold">You don't have access yet</h1>
        <p className="text-sm text-muted-foreground">Ask an administrator to invite the email address you signed in with.</p>
        <SignOutButton><Button variant="outline">Sign out</Button></SignOutButton>
      </div>
    );
  }
  return <>{children}</>;
}

function ProtectedRoute({ component: Component }: { component: React.ComponentType<any> }) {
  return (
    <>
      <Show when="signed-in">
        <RequireAccess>
          <Layout>
            <Component />
          </Layout>
        </RequireAccess>
      </Show>
      <Show when="signed-out">
        <Redirect to="/sign-in" />
      </Show>
    </>
  );
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const qc = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (
        prevUserIdRef.current !== undefined &&
        prevUserIdRef.current !== userId
      ) {
        qc.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsubscribe;
  }, [addListener, qc]);

  return null;
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        <Switch>
          <Route path="/" component={HomeRedirect} />
          <Route path="/sign-in/*?" component={SignInPage} />
          <Route path="/sign-up/*?" component={SignUpPage} />
          
          <Route path="/dashboard" component={() => <ProtectedRoute component={Dashboard} />} />
          <Route path="/alerts" component={() => <ProtectedRoute component={Alerts} />} />
          <Route path="/alerts/:id"><ProtectedRoute component={AlertDetails} /></Route>
          <Route path="/incidents" component={() => <ProtectedRoute component={Incidents} />} />
          <Route path="/vulnerabilities" component={() => <ProtectedRoute component={Vulnerabilities} />} />
          <Route path="/agents" component={() => <ProtectedRoute component={Agents} />} />
          <Route path="/mitre" component={() => <ProtectedRoute component={Mitre} />} />
          <Route path="/compliance" component={() => <ProtectedRoute component={Compliance} />} />
          <Route path="/reports" component={() => <ProtectedRoute component={Reports} />} />
          <Route path="/reports/:id" component={() => <ProtectedRoute component={ReportDetails} />} />
          <Route path="/ai-assistant/:id?" component={() => <ProtectedRoute component={AiAssistant} />} />
          <Route path="/rule-tuning" component={() => <ProtectedRoute component={RuleTuning} />} />
          <Route path="/activity-log" component={() => <ProtectedRoute component={ActivityLog} />} />
          <Route path="/settings/:tab?"><ProtectedRoute component={Settings} /></Route>
          
          <Route component={NotFound} />
        </Switch>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  useEffect(() => {
    document.documentElement.classList.add('dark');
  }, []);

  return (
    <TooltipProvider>
      <WouterRouter base={basePath}>
        <ClerkProviderWithRoutes />
      </WouterRouter>
      <Toaster />
    </TooltipProvider>
  );
}

export default App;
