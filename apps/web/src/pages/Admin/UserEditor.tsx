import { useState, type FormEvent } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from '@mui/material';
import { requestJson } from '../../api/request';
import type { SiteUser } from '../../store/api/apiSlice';

export default function UserEditor({ user, close, saved }: { user?: SiteUser; close: () => void; saved: () => void }) {
  const [username, setUsername] = useState(user?.username ?? user?.loginName ?? '');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function generate() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    setPassword(Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => chars[byte & 63]).join(''));
    setVisible(true);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await requestJson('/users' + (user ? '/' + user.id : ''), {
        method: user ? 'PATCH' : 'POST',
        body: JSON.stringify({ username: username.trim(), ...(password && { password }) }),
      });
      saved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The account could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={busy ? undefined : close} aria-labelledby="edit-account-title" fullWidth maxWidth="xs">
      <form onSubmit={submit}>
        <DialogTitle id="edit-account-title">{user ? 'Edit user' : 'Create user'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField label="Username" autoFocus required value={username} onChange={(e) => setUsername(e.target.value)}
              autoComplete="off" inputProps={{ maxLength: 40 }} helperText="3–40 letters, numbers, dots, underscores or hyphens." />
            <TextField label="Password" required={!user?.loginName} value={password} onChange={(e) => setPassword(e.target.value)}
              type={visible ? 'text' : 'password'} autoComplete="new-password" inputProps={{ minLength: 12, maxLength: 128 }}
              helperText={user?.loginName ? 'Leave blank to keep the current password.' : 'Use at least 12 characters.'} />
            <Stack direction="row" flexWrap="wrap" gap={1}>
              <Button onClick={generate}>Generate password</Button>
              <Button onClick={() => setVisible(!visible)}>{visible ? 'Hide password' : 'Show password'}</Button>
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={busy}>{busy ? 'Saving…' : 'Save user'}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
