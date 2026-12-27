import { UserButton } from "@clerk/react";
import { useGetCurrentUser } from "@workspace/api-client-react";
import { MobileNavigation, Navigation } from "@/components/navigation";
import { OrganizationSwitcher } from "@/components/organization-switcher";

export default function Layout({ children }: { children: React.ReactNode }) {
  const { data: me } = useGetCurrentUser();

  return (
    <div className="flex h-dvh w-full bg-background overflow-hidden font-sans print:block print:h-auto print:overflow-visible">
      <aside className="hidden w-64 flex-shrink-0 flex-col border-r border-border bg-card lg:flex print:hidden">
        <Navigation />
      </aside>

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden print:block print:overflow-visible">
        <header className="h-16 flex-shrink-0 border-b border-border bg-background/95 backdrop-blur flex items-center justify-between gap-3 px-4 md:px-6 z-10 print:hidden">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <MobileNavigation />
            {me?.isPlatformAdmin && <OrganizationSwitcher currentId={me.organizationId} />}
          </div>
          <UserButton
            appearance={{
              elements: {
                userButtonAvatarBox: "h-8 w-8",
                userButtonPopoverCard: "bg-card border-border",
              }
            }}
          />
        </header>

        <main className="flex-1 overflow-y-auto p-4 md:p-6 print:overflow-visible print:p-0">
          {children}
        </main>
      </div>
    </div>
  );
}
