import { useGetCurrentUser } from "@workspace/api-client-react";
import { useLocation } from "wouter";
import { ConnectionSettings } from "@/components/settings/connection-settings";
import { TeamSettings } from "@/components/settings/team-settings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function Settings() {
  const { data: me } = useGetCurrentUser();
  const [location, setLocation] = useLocation();

  if (!me) return null;

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
      {me.role !== "admin" ? (
        <p className="text-muted-foreground">Only administrators can change settings.</p>
      ) : (
        <Tabs
          value={location.startsWith("/settings/connections") ? "connections" : "team"}
          onValueChange={(tab) => setLocation(`/settings/${tab}`)}
        >
          <TabsList>
            <TabsTrigger value="team">Team</TabsTrigger>
            <TabsTrigger value="connections">Wazuh connections</TabsTrigger>
          </TabsList>
          <TabsContent value="team" className="mt-6"><TeamSettings /></TabsContent>
          <TabsContent value="connections" className="mt-6"><ConnectionSettings /></TabsContent>
        </Tabs>
      )}
    </div>
  );
}
