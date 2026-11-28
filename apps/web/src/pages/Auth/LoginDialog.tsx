import { useState, type FormEvent } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from '@mui/material';
import { ApiRequestError, requestJson } from '../../api/request';
import { apiSlice } from '../../store/api/apiSlice';
import { useAppDispatch } from '../../store/hooks';

export default function LoginDialog({ close }: { close: () => void }) {
  const dispatch = useAppDispatch();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await requestJson('/auth/login', { method: 'POST', body: JSON.stringify({ username: username.trim(), password }) });
      dispatch(apiSlice.util.resetApiState());
      close();
    } catch (reason) {
      setError(reason instanceof ApiRequestError && reason.status === 401
        ? 'Invalid username or password.'
        : reason instanceof ApiRequestError && reason.status === 429
          ? 'Too many sign-in attempts. Try again in a minute.'
          : 'Sign-in failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={busy ? undefined : close} aria-labelledby="sign-in-title" fullWidth maxWidth="xs">
      <form onSubmit={submit}>
        <DialogTitle id="sign-in-title">Sign in</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField label="Username" autoFocus required value={username} autoComplete="username"
              onChange={(event) => setUsername(event.target.value)} inputProps={{ maxLength: 40 }} />
            <TextField label="Password" required type="password" value={password} autoComplete="current-password"
              onChange={(event) => setPassword(event.target.value)} inputProps={{ maxLength: 128 }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={busy || !username.trim() || !password}>
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
