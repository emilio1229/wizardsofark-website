import UserEditor from './UserEditor';
import { requestJson } from '../../api/request';
import { useAppDispatch } from '../../store/hooks';
import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Divider,
  FormControlLabel,
  FormGroup,
  MenuItem,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import {
  apiSlice,
  type SiteUser,
  useAssignUserRoleMutation,
  useCreateRoleMutation,
  useDeleteRoleMutation,
  useGetCurrentUserQuery,
  useGetPermissionsQuery,
  useGetRolesQuery,
  useGetUsersQuery,
} from '../../store/api/apiSlice';

export default function AdminPage(): JSX.Element {
  const dispatch = useAppDispatch();
  const [editor, setEditor] = useState<SiteUser | null>();
  const user = useGetCurrentUserQuery(undefined);
  const account = user.isError ? undefined : user.data;
  const isAdmin = account?.role === 'admin';
  const canManageRoles = isAdmin || Boolean(account?.permissions.includes('roles.manage'));
  const canManageUsers = isAdmin || Boolean(account?.permissions.includes('users.manage'));
  const canManageEvents = isAdmin || Boolean(account?.permissions.includes('events.manage'));
  const canAccessSiteAdmin = isAdmin || Boolean(account?.permissions.some((permission) => [
    'site.admin.access',
    'roles.manage',
    'users.manage',
  ].includes(permission)));
  const roles = useGetRolesQuery(undefined, { skip: !canManageRoles && !canManageUsers });
  const users = useGetUsersQuery(undefined, { skip: !canManageUsers });
  const permissions = useGetPermissionsQuery(undefined, { skip: !canManageRoles });
  const [createRole] = useCreateRoleMutation();
  const [assignUserRole] = useAssignUserRoleMutation();
  const [deleteRole] = useDeleteRoleMutation();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [permissionKeys, setPermissionKeys] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  if (user.isLoading) {
    return <Typography>Loading account...</Typography>;
  }
  if (!canAccessSiteAdmin && !canManageEvents) {
    return <Alert severity="error">Administrator access required.</Alert>;
  }

  const handleCreateRole = async () => {
    setMessage(null);
    try {
      await createRole({
        name,
        description,
        permissionKeys,
      }).unwrap();
      setName('');
      setDescription('');
      setPermissionKeys([]);
      setMessage('Role created.');
    } catch {
      setMessage('Role could not be created.');
    }
  };

  const handleDeleteRole = async (roleId: string) => {
    if (!window.confirm('Delete this role? Assigned users must be moved first.')) return;
    try {
      await deleteRole(roleId).unwrap();
      setMessage('Role deleted.');
    } catch {
      setMessage('Role could not be deleted. Remove assigned users first.');
    }
  };

  const handleAssignRole = async (userId: string, roleId: string) => {
    try {
      await assignUserRole({ userId, roleId: roleId || null }).unwrap();
      setMessage('User role updated.');
    } catch {
      setMessage('User role could not be updated.');
    }
  };

  async function deleteUser(account: SiteUser) {
    if (!window.confirm('Delete ' + account.username + '?')) return;
    try {
      await requestJson('/users/' + account.id, { method: 'DELETE' });
      dispatch(apiSlice.util.invalidateTags(['Users', 'Roles']));
      setMessage('User deleted.');
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'User could not be deleted.');
    }
  }

  return (
    <Stack spacing={4} sx={{ maxWidth: 720, mx: 'auto', py: { xs: 4, md: 8 }, px: 2 }}>
      <Box>
        <Typography variant="h3">Site Admin</Typography>
        <Typography color="text.secondary">Manage website accounts, roles, and permissions.</Typography>
      </Box>
      {canManageEvents && <Button component={Link} to="/admin/events" variant="outlined" sx={{ alignSelf: 'start' }}>Manage events and claims</Button>}
      {message ? <Alert severity="info">{message}</Alert> : null}
      {canManageRoles ? <Stack spacing={2}>
        <Typography variant="h5">Create role</Typography>
        <TextField label="Name" value={name} onChange={(event) => setName(event.target.value)} />
        <TextField label="Description" value={description} onChange={(event) => setDescription(event.target.value)} />
        <Typography variant="subtitle1">Permissions</Typography>
        <FormGroup>
          {permissions.data?.map((permission) => (
            <FormControlLabel
              key={permission.key}
              control={
                <Checkbox
                  checked={permissionKeys.includes(permission.key)}
                  onChange={(event) =>
                    setPermissionKeys((current) =>
                      event.target.checked
                        ? [...current, permission.key]
                        : current.filter((key) => key !== permission.key),
                    )
                  }
                />
              }
              label={`${permission.label} — ${permission.description}`}
            />
          ))}
        </FormGroup>
        <Button variant="contained" onClick={() => void handleCreateRole()} disabled={!name.trim()}>Create role</Button>
      </Stack> : null}
      <Divider />
      {canManageRoles ? <Stack spacing={2}>
        <Typography variant="h5">Roles and permissions</Typography>
        <Table size="small">
          <TableHead><TableRow><TableCell>Role</TableCell><TableCell>Description</TableCell><TableCell>Permissions</TableCell><TableCell>Users</TableCell><TableCell>Actions</TableCell></TableRow></TableHead>
          <TableBody>
            {roles.data?.map((role) => (
              <TableRow key={role.id}>
                <TableCell>{role.name}</TableCell>
                <TableCell>{role.description ?? '—'}</TableCell>
                <TableCell>{role.permissions.length ? role.permissions.map(({ permission }) => permission.key).join(', ') : 'No permissions assigned'}</TableCell>
                <TableCell>{role._count?.users ?? 0}</TableCell>
                <TableCell>
                  <Button
                    color="error"
                    size="small"
                    disabled={role.name === 'admin' || (role._count?.users ?? 0) > 0}
                    onClick={() => void handleDeleteRole(role.id)}
                  >
                    Delete
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Stack> : null}
      <Divider />
      {canManageUsers ? <Stack spacing={2}>
        <Typography variant="h5">Users</Typography>
        <Button onClick={() => setEditor(null)} variant="contained" sx={{ alignSelf: 'start' }}>Create user</Button>
        {editor !== undefined && <UserEditor user={editor ?? undefined} close={() => setEditor(undefined)} saved={() => {
          setEditor(undefined);
          dispatch(apiSlice.util.invalidateTags(['Users', 'Roles', 'Auth']));
          setMessage('User saved.');
        }} />}
        <Box sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead><TableRow><TableCell>Username</TableCell><TableCell>Status</TableCell><TableCell>Assigned role</TableCell><TableCell>Actions</TableCell></TableRow></TableHead>
          <TableBody>
            {users.data?.map((siteUser) => (
              <TableRow key={siteUser.id}>
                <TableCell>{siteUser.username ?? 'Unnamed user'}</TableCell>
                <TableCell>{siteUser.loginName ? siteUser.status : 'Password setup required'}</TableCell>
                <TableCell>
                  <Select size="small" disabled={siteUser.id === account?.id} inputProps={{ 'aria-label': 'Role for ' + siteUser.username }} value={siteUser.role?.id ?? ''} displayEmpty onChange={(event) => void handleAssignRole(siteUser.id, event.target.value)}>
                    <MenuItem value="">No assigned role</MenuItem>
                    {roles.data?.map((role) => <MenuItem key={role.id} value={role.id}>{role.name}</MenuItem>)}
                  </Select>
                </TableCell>
                <TableCell>
                  <Button aria-label={'Edit ' + siteUser.username} onClick={() => setEditor(siteUser)}>Edit</Button>
                  <Button aria-label={'Delete ' + siteUser.username} color="error" disabled={siteUser.id === account?.id} onClick={() => void deleteUser(siteUser)}>Delete</Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </Box>
      </Stack> : null}
    </Stack>
  );
}
