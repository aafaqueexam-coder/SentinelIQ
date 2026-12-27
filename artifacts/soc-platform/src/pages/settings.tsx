import { useGetCurrentUser } from "@workspace/api-client-react";
import { useLocation } from "wouter";
import { ConnectionSettings } from "@/components/settings/connection-settings";
import { DataSettings } from "@/components/settings/data-settings";
import { NotificationSettings } from "@/components/settings/notification-settings";
import { OrganizationSettings } from "@/components/settings/organization-settings";
import { TeamSettings } from "@/components/settings/team-settings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { canOpenSettings } from "@/lib/permissions";

const NOTIFICATIONS = { id: "notifications", label: "Notifications", Content: NotificationSettings };
const ADMIN_TABS = [
  { id: "team", label: "Team", Content: TeamSettings },
  { id: "connections", label: "Wazuh connections", Content: ConnectionSettings },
  NOTIFICATIONS,
  { id: "data", label: "Data", Content: DataSettings },
  { id: "organization", label: "Organization", Content: OrganizationSettings },
];

export default function Settings() {
  const { data: me } = useGetCurrentUser();
  const [location, setLocation] = useLocation();

  if (!me) return null;
  // Managers only look after notifications
  const tabs = me.role === "admin" ? ADMIN_TABS : [NOTIFICATIONS];

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
      {!canOpenSettings(me.role) ? (
        <p className="text-muted-foreground">Only administrators and managers can change settings.</p>
      ) : (
        <Tabs
          value={(tabs.find(({ id }) => location === `/settings/${id}`) ?? tabs[0]).id}
          onValueChange={(tab) => setLocation(`/settings/${tab}`)}
        >
          <TabsList className="h-auto max-w-full flex-wrap justify-start">
            {tabs.map(({ id, label }) => <TabsTrigger key={id} value={id}>{label}</TabsTrigger>)}
          </TabsList>
          {tabs.map(({ id, Content }) => <TabsContent key={id} value={id} className="mt-6"><Content /></TabsContent>)}
        </Tabs>
      )}
    </div>
  );
}
