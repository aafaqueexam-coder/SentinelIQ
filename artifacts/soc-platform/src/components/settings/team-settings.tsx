import { useState, type FormEvent } from "react";
import {
  getListUsersQueryKey, useGetCurrentUser, useInviteUser, useListUsers, useRemoveUser, useUpdateUser,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { ConfirmDelete } from "@/components/settings/confirm-delete";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

const ROLES = [
  { value: "auditor", label: "Auditor", description: "read only, including the activity log" },
  { value: "analyst", label: "Analyst", description: "also works on alerts, incidents and vulnerabilities" },
  { value: "manager", label: "Manager", description: "also runs rule tuning and manages reports and notifications" },
  { value: "admin", label: "Admin", description: "also manages people, Wazuh connections and settings, and sees the activity log" },
];

function RoleSelect({ id, label, value, onChange }: { id?: string; label?: string; value: string; onChange: (role: string) => void }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label={label} className="w-[140px]"><SelectValue /></SelectTrigger>
      <SelectContent>
        {ROLES.map((role) => <SelectItem key={role.value} value={role.value}>{role.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/** Invites get a random id until the first sign-in replaces it with the Clerk id. */
const hasSignedIn = (userId: string) => userId.startsWith("user_");

export function TeamSettings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: me } = useGetCurrentUser();
  const { data: users, isLoading, isError } = useListUsers();
  const { mutateAsync: invite, isPending: isInviting } = useInviteUser();
  const { mutateAsync: updateUser } = useUpdateUser();
  const { mutateAsync: removeUser } = useRemoveUser();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("analyst");

  const run = async (action: () => Promise<unknown>, success: string, failure: string): Promise<boolean> => {
    let succeeded = true;
    try {
      await action();
      toast({ title: success });
    } catch (error) {
      succeeded = false;
      toast({ title: failure, description: apiErrorMessage(error), variant: "destructive" });
    }
    await queryClient.invalidateQueries({ queryKey: getListUsersQueryKey() });
    return succeeded;
  };

  const handleInvite = async (event: FormEvent) => {
    event.preventDefault();
    const invited = await run(
      () => invite({ data: { email: email.trim(), role } }),
      `${email.trim()} can now sign up`,
      "Could not invite this person",
    );
    if (invited) setEmail("");
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Invite someone</CardTitle>
          <CardDescription>
            No email is sent. Ask them to open this website and sign up with the address you enter here.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleInvite} className="flex flex-wrap items-end gap-3">
            <div className="grid gap-2 flex-1 min-w-[220px]">
              <Label htmlFor="invite-email">Email</Label>
              <Input id="invite-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="invite-role">Role</Label>
              <RoleSelect id="invite-role" value={role} onChange={setRole} />
            </div>
            <Button type="submit" disabled={!email.trim() || isInviting}>Invite</Button>
          </form>
          <ul className="text-xs text-muted-foreground space-y-1">
            {ROLES.map((r) => <li key={r.value}><strong>{r.label}:</strong> {r.description}</li>)}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-lg">People</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="w-12"><span className="sr-only">Remove</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!users ? (
                <TableRow>
                  <TableCell colSpan={4} className="h-24 text-center text-muted-foreground">
                    {isLoading ? "Loading…" : isError ? "Could not load people. Please reload the page." : ""}
                  </TableCell>
                </TableRow>
              ) : users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell>
                    <div>{user.email}</div>
                    {user.name && <div className="text-xs text-muted-foreground">{user.name}</div>}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{hasSignedIn(user.id) ? "Active" : "Invited"}</Badge>
                  </TableCell>
                  {user.id === me?.id ? (
                    <TableCell colSpan={2} className="text-muted-foreground">
                      {ROLES.find((r) => r.value === me.role)?.label ?? me.role} (you)
                    </TableCell>
                  ) : (
                    <>
                      <TableCell>
                        <RoleSelect
                          label={`Role of ${user.email}`}
                          value={user.role}
                          onChange={(newRole) => run(() => updateUser({ id: user.id, data: { role: newRole } }), "Role updated", "Could not change the role")}
                        />
                      </TableCell>
                      <TableCell>
                        <ConfirmDelete
                          label={`Remove ${user.email}`}
                          title={`Remove ${user.email}?`}
                          description="They lose access immediately. You can invite them again later."
                          onConfirm={() => run(() => removeUser({ id: user.id }), "Person removed", "Could not remove this person")}
                        />
                      </TableCell>
                    </>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
