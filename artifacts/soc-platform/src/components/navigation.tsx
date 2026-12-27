import { useState } from "react";
import { useGetCurrentUser } from "@workspace/api-client-react";
import {
  AlertTriangle, Bot, Bug, CheckSquare, Crosshair, FileText, History, LayoutDashboard, Menu, Server, Settings, ShieldAlert, SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { canOpenSettings, canSeeActivityLog } from "@/lib/permissions";

const PAGES = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/alerts", label: "Alerts", icon: AlertTriangle },
  { href: "/incidents", label: "Incidents", icon: ShieldAlert },
  { href: "/vulnerabilities", label: "Vulnerabilities", icon: Bug },
  { href: "/agents", label: "Agents", icon: Server },
  { href: "/mitre", label: "MITRE ATT&CK", icon: Crosshair },
  { href: "/compliance", label: "Compliance", icon: CheckSquare },
  { href: "/reports", label: "Reports", icon: FileText },
  { href: "/ai-assistant", label: "AI Assistant", icon: Bot },
  { href: "/rule-tuning", label: "Rule Tuning", icon: SlidersHorizontal },
];

function NavigationLink({ href, label, icon: Icon, onClick }: { href: string; label: string; icon: LucideIcon; onClick?: () => void }) {
  const [location] = useLocation();
  const isActive = location === href || location.startsWith(`${href}/`);
  return (
    <Link
      href={href} onClick={onClick} aria-current={isActive ? "page" : undefined}
      className={`flex items-center gap-3 rounded-md px-3 py-2 transition-colors ${isActive ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}
    >
      <Icon className="h-4 w-4" />
      <span className="text-sm">{label}</span>
    </Link>
  );
}

/** The logo and the links to all pages. */
export function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const { data: me } = useGetCurrentUser();
  return (
    <>
      <div className="flex h-16 flex-shrink-0 items-center gap-2 border-b border-border px-6">
        <ShieldAlert className="h-6 w-6 text-primary" />
        <span className="text-lg font-bold tracking-tight">SentinelIQ</span>
      </div>
      <nav aria-label="Pages" className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-4">
          {PAGES.map((page) => <NavigationLink key={page.href} {...page} onClick={onNavigate} />)}
          {canSeeActivityLog(me?.role) && <NavigationLink href="/activity-log" label="Activity Log" icon={History} onClick={onNavigate} />}
        </div>
        {canOpenSettings(me?.role) && (
          <div className="border-t border-border p-4"><NavigationLink href="/settings" label="Settings" icon={Settings} onClick={onNavigate} /></div>
        )}
      </nav>
    </>
  );
}

/** The same links behind a button, for screens without room for the side menu. */
export function MobileNavigation() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Sheet open={isOpen} onOpenChange={setIsOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="shrink-0 lg:hidden" aria-label="Open menu"><Menu className="h-5 w-5" /></Button>
      </SheetTrigger>
      <SheetContent side="left" className="flex w-72 max-w-[85vw] flex-col gap-0 bg-card p-0">
        <SheetTitle className="sr-only">Menu</SheetTitle>
        <SheetDescription className="sr-only">Links to all pages</SheetDescription>
        <Navigation onNavigate={() => setIsOpen(false)} />
      </SheetContent>
    </Sheet>
  );
}
