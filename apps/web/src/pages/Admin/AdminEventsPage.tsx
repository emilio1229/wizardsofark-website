import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Alert, Box, Button, Checkbox, FormControlLabel, IconButton, MenuItem, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { DateTimePicker } from '@mui/x-date-pickers/DateTimePicker';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import dayjs, { type Dayjs } from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { Link } from 'react-router-dom';
import {
  claimStatuses, huntRequest, huntStatuses, type AdminClaim, type AdminHunt,
} from '../../api/hunts';
import { useGetCurrentUserQuery } from '../../store/api/apiSlice';

dayjs.extend(utc);

type EventFields = Omit<AdminHunt, 'slots' | 'legacy' | 'claimed' | 'codeCount' | 'id' | 'configured' | 'updatedAt' | 'deletedAt' | 'startsAt' | 'endsAt'>;
const blankEvent: EventFields = {
  slug: '', title: '', chapter: '', description: '', riddle: '', rules: [], reward: '',
  status: 'DRAFT', maximumWinners: 1, maximumClaimsPerPlayer: 1,
  verificationMode: 'ALL', closeOnCodes: true, closeOnWinners: true,
};
const label = (value: string) => value.toLowerCase().split('_').map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');
const showDate = (value: string | null) => value ? new Date(value).toLocaleString() : '—';
const errorText = (error: unknown) => error instanceof Error ? error.message : 'The request failed.';

function UtcDateTimePicker({ label, value, onChange, disabled }: {
  label: string;
  value: Dayjs | null;
  onChange: (value: Dayjs | null) => void;
  disabled?: boolean;
}) {
  return (
    <DateTimePicker label={label} value={value} onChange={onChange} disabled={disabled}
      timezone="UTC" desktopModeMediaQuery="@media (min-width: 900px) and (pointer: fine)" ampm={false} format="DD/MM/YYYY HH:mm:ss"
      views={['year', 'month', 'day', 'hours', 'minutes', 'seconds']}
      timeSteps={{ minutes: 1, seconds: 1 }}
      enableAccessibleFieldDOMStructure
      slotProps={{ field: { clearable: true }, textField: { fullWidth: true }, actionBar: { actions: ['clear', 'cancel', 'accept'] } }} />
  );
}

function EventEditor({ event, saved }: { event?: AdminHunt; saved: (event: AdminHunt) => void }) {
  const [fields, setFields] = useState<EventFields>(event ?? blankEvent);
  const [startsAt, setStartsAt] = useState(() => event?.startsAt ? dayjs.utc(event.startsAt) : null);
  const [endsAt, setEndsAt] = useState(() => event?.endsAt ? dayjs.utc(event.endsAt) : null);
  const [codes, setCodes] = useState(() => Array.from({ length: event?.codeCount || 1 }, (_, index) => ({
    key: index, saved: event?.slots[index], value: '',
  })));
  const individual = fields.verificationMode === 'INDIVIDUAL';
  const locked = !!event?.claimed && !individual;
  const normalized = codes.map(({ value }) => value.trim().toUpperCase());
  const keepLegacy = event?.legacy && !individual && codes.length === event.codeCount && !normalized.some(Boolean);
  const invalid = normalized.map((value) => value && (!/^[A-Z0-9-]{1,32}$/.test(value)
    ? 'Use up to 32 letters, numbers or hyphens.'
    : normalized.indexOf(value) !== normalized.lastIndexOf(value) ? 'Codes must be unique.' : ''));

  const codeGroup = useRef<HTMLFieldSetElement>(null);
  function resize(next: typeof codes, index: number) {
    requestAnimationFrame(() => {
      const group = codeGroup.current;
      const target = group?.querySelectorAll<HTMLInputElement>('input')[Math.min(index, next.length - 1)];
      if (target && !target.disabled) target.focus();
      else group?.querySelector<HTMLButtonElement>('[data-add-code]')?.focus();
    });
    setCodes(next);
    if (individual && fields.maximumWinners === codes.length) setFields({ ...fields, maximumWinners: next.length });
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(change: FormEvent) {
    change.preventDefault();
    if (fields.status !== 'DRAFT' && !keepLegacy && codes.some(({ saved }, i) => !normalized[i] && !saved?.configured)) {
      setError('Fill every verification code before publishing.');
      return;
    }
    if (invalid.some(Boolean)) {
      setError('Correct the highlighted verification codes.');
      return;
    }
    if ([startsAt, endsAt].some((date) => date && !date.isValid())) {
      setError('Enter a valid start and end date or clear the incomplete field.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const { slug, title, chapter, description, riddle, rules, reward, status, maximumWinners } = fields;
      const result = await huntRequest<AdminHunt>('/admin/events' + (event ? '/' + event.id : ''), {
        method: event ? 'PATCH' : 'POST',
        body: JSON.stringify({
          slug, title, chapter, description, riddle, rules: rules.filter((rule) => rule.trim()),
          reward, startsAt: startsAt?.startOf('day').toISOString() ?? null,
          endsAt: endsAt?.startOf('day').toISOString() ?? null, status, maximumWinners,
          ...(event && { updatedAt: event.updatedAt }),
          verificationMode: fields.verificationMode, maximumClaimsPerPlayer: fields.maximumClaimsPerPlayer,
          closeOnCodes: fields.closeOnCodes, closeOnWinners: fields.closeOnWinners,
          ...(!keepLegacy && { codes: codes.map(({ saved }, i) => normalized[i] || (saved ? { id: saved.id } : '')) }),
        }),
      });
      saved(result);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack component="form" onSubmit={submit} spacing={2}>
      <Typography component="h2" variant="h5">{event ? 'Edit event' : 'Create event'}</Typography>
      <TextField label="Slug" required disabled={Boolean(event)} value={fields.slug}
        placeholder="ember-trail" InputLabelProps={{ shrink: true }} helperText="Use lowercase letters, numbers, and hyphens."
        inputProps={{ maxLength: 80, pattern: '[a-z0-9]+(?:-[a-z0-9]+)*' }}
        onChange={(e) => setFields({ ...fields, slug: e.target.value })} />
      {([
        ['title', 'Title', 120, 'The Ember Trail'],
        ['chapter', 'Chapter', 160, 'Chapter I — The Keeper of Ash'],
        ['description', 'Description', 5000, 'Follow the clues, collect the sacred codes, and return here to complete the hunt.'],
        ['riddle', 'Public riddle', 5000, 'I wait where the last ember glows,\nand only the wind knows where it goes.'],
        ['reward', 'Reward description', 1000, 'One event trophy and 500 EOS.'],
      ] as const).map(([key, name, max, example]) => (
        <TextField key={key} label={name} required={key !== 'reward'} multiline={max >= 1000}
          placeholder={example} InputLabelProps={{ shrink: true }}
          inputProps={{ maxLength: max }} value={fields[key]} onChange={(e) => setFields({ ...fields, [key]: e.target.value })} />
      ))}
      <TextField label="Rules" helperText="Enter one rule per line." required multiline value={fields.rules.join('\n')}
        placeholder={'Solo players and teams are welcome.\nKeep codes private.\nSave screenshots of each discovery.'} InputLabelProps={{ shrink: true }}
        onChange={(e) => setFields({ ...fields, rules: e.target.value.split('\n') })} />
      <TextField select label="Event status" helperText="Use Draft while setting up, or Scheduled to open at the start time." value={fields.status} onChange={(e) => setFields({ ...fields, status: e.target.value as EventFields['status'] })}>
        {huntStatuses.map((status) => <MenuItem key={status} value={status}>{label(status)}</MenuItem>)}
      </TextField>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
        {([
          ['Start date (UTC)', startsAt, setStartsAt, 'Opens at 00:00 UTC on this date.'],
          ['End date (UTC)', endsAt, setEndsAt, 'Closes at 00:00 UTC on this date.'],
        ] as const).map(([label, value, onChange, helperText]) => (
          <DatePicker key={label} label={label} value={value} onChange={onChange}
            timezone="UTC" format="DD/MM/YYYY" desktopModeMediaQuery="@media (min-width: 900px) and (pointer: fine)"
            enableAccessibleFieldDOMStructure slotProps={{
              field: { clearable: true },
              textField: { fullWidth: true, helperText },
              actionBar: { actions: ['clear', 'cancel', 'accept'] },
            }} />
        ))}
      </Stack>
      <TextField select label="Verification Mode" value={fields.verificationMode} disabled={!!event?.claimed}
        onChange={(e) => setFields({ ...fields, verificationMode: e.target.value as EventFields['verificationMode'],
          maximumWinners: e.target.value === 'INDIVIDUAL' ? codes.length : 1, maximumClaimsPerPlayer: 1 })}>
        <MenuItem value="ALL">All Codes Required</MenuItem>
        <MenuItem value="INDIVIDUAL">Individual Codes</MenuItem>
      </TextField>
      <Stack component="fieldset" ref={codeGroup} spacing={2} sx={{ m: 0, minWidth: 0, border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 2 }}>
        <Typography component="legend" aria-live="polite">Verification codes ({codes.length})</Typography>
        {event && <Typography variant="body2">
          {event.legacy && event.configured ? event.codeCount : event.slots.filter((slot) => slot.configured).length} saved codes · {event.claimed} successful claims
        </Typography>}
        <Typography variant="body2" color="text.secondary">
          {locked ? 'The winning set is locked to preserve existing claims.' : event?.legacy ? 'Leave all fields blank to keep the original set. To replace it, enter a complete new set.'
            : individual ? 'Each code can be claimed once. Leave saved codes blank to keep them.'
              : 'Players must enter every code in order. Leave saved codes blank to keep them.'}
        </Typography>
        {codes.map(({ key, saved, value }, index) => (
          <Stack key={key} direction="row" spacing={1} alignItems="center">
            <TextField fullWidth label={'Verification code ' + (index + 1)} type="password" autoComplete="new-password" value={value}
              disabled={locked || saved?.claimed} error={!!invalid[index]}
              helperText={invalid[index] || (locked || saved?.claimed ? 'Claimed' : saved?.configured ? 'Saved · Unclaimed' : 'Letters, numbers or hyphens')}
              inputProps={{ maxLength: 64, spellCheck: false }}
              required={fields.status !== 'DRAFT' && !keepLegacy && !saved?.configured}
              onBlur={() => setCodes((items) => items.map((item, i) => i === index ? { ...item, value: item.value.trim() } : item))}
              onChange={(e) => setCodes(codes.map((item, i) => i === index ? { ...item, value: e.target.value } : item))} />
            {codes.length > 1 && <IconButton aria-label={'Remove code ' + (index + 1)} disabled={locked || saved?.claimed}
              onClick={() => resize(codes.filter((_, i) => i !== index), index)}><DeleteOutline /></IconButton>}
          </Stack>
        ))}
        <Button data-add-code variant="outlined" disabled={locked || codes.length >= 1000}
          onClick={() => resize([...codes, { key: codes[codes.length - 1].key + 1, value: '', saved: undefined }], codes.length)}>+ Add Code</Button>
      </Stack>
      <TextField label="Maximum winners" type="number" required value={fields.maximumWinners || ''}
        disabled={!!keepLegacy} helperText={keepLegacy ? 'Original hunts close on the first correct submission.' : 'Each successful submission reserves one reward.'}
        inputProps={{ min: Math.max(1, event?.claimed ?? 0), max: individual ? codes.length : 1000, step: 1 }}
        onChange={(e) => setFields({ ...fields, maximumWinners: Number(e.target.value) })} />
      <TextField label="Maximum successful claims per player" type="number" required disabled={!individual}
        value={fields.maximumClaimsPerPlayer || ''} helperText="Guest limits apply per browser."
        inputProps={{ min: 1, max: fields.maximumWinners, step: 1 }}
        onChange={(e) => setFields({ ...fields, maximumClaimsPerPlayer: Number(e.target.value) })} />
      <FormControlLabel label="Automatically close when the winner limit is reached"
        control={<Checkbox checked={fields.closeOnWinners} disabled={!!keepLegacy}
          onChange={(_, closeOnWinners) => setFields({ ...fields, closeOnWinners })} />} />
      {individual && <FormControlLabel label="Automatically close when all codes are claimed"
        control={<Checkbox checked={fields.closeOnCodes}
          onChange={(_, closeOnCodes) => setFields({ ...fields, closeOnCodes })} />} />}
      {error && <Alert severity="error">{error}</Alert>}
      <Button type="submit" disabled={busy} variant="contained" sx={{ alignSelf: 'start' }}>Save event</Button>
    </Stack>
  );
}

function ClaimEditor({ claim, saved, close }: { claim: AdminClaim; saved: (claim: AdminClaim) => void; close: () => void }) {
  const [fields, setFields] = useState(claim);
  const [ticketSubmittedAt, setTicketSubmittedAt] = useState(() => claim.ticketSubmittedAt ? dayjs.utc(claim.ticketSubmittedAt) : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rewarded = claim.status === 'REWARDED';

  async function save(change: FormEvent) {
    change.preventDefault();
    if (!rewarded && ticketSubmittedAt && !ticketSubmittedAt.isValid()) {
      setError('Enter a valid ticket date and time or clear the field.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await huntRequest<AdminClaim>('/admin/claims/' + claim.id, {
        method: 'PATCH',
        body: JSON.stringify({
          updatedAt: claim.updatedAt,
          adminNotes: fields.adminNotes || null,
          ...(!rewarded && {
            status: fields.status, characterName: fields.characterName || null, tribeName: fields.tribeName || null,
            ticketReference: fields.ticketReference || null,
            ticketSubmittedAt: ticketSubmittedAt?.toISOString() ?? null,
          }),
        }),
      });
      saved(result);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack component="form" onSubmit={save} spacing={2} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2 }}>
      <Typography component="h3" variant="h6">{claim.code}</Typography>
      <Typography>{claim.discordUsername ? '@' + claim.discordUsername : claim.accountUsername ?? 'Guest'} ({claim.accountId})</Typography>
      {claim.awaitingDiscordUsername && <Typography>Awaiting Discord username</Typography>}
      <Typography>Website verification {showDate(claim.verifiedAt)}</Typography>
      <Typography>Last reviewed {showDate(claim.reviewedAt)}{claim.reviewerId ? ' by ' + claim.reviewerId : ''}</Typography>
      {claim.rewardedAt && <Typography>Reward issued {showDate(claim.rewardedAt)}</Typography>}
      {([['ticketReference', 'Discord ticket reference', 300], ['characterName', 'Character name', 120], ['tribeName', 'Tribe name', 120]] as const).map(([key, name, max]) => (
        <TextField key={key} label={name} value={fields[key] ?? ''} disabled={rewarded} inputProps={{ maxLength: max }}
          onChange={(e) => setFields({ ...fields, [key]: e.target.value })} />
      ))}
      <UtcDateTimePicker label="Discord ticket submission (UTC)" value={ticketSubmittedAt}
        onChange={setTicketSubmittedAt} disabled={rewarded} />
      <TextField select label="Claim status" disabled={rewarded} value={fields.status}
        onChange={(e) => setFields({ ...fields, status: e.target.value as AdminClaim['status'] })}>
        {claimStatuses.filter((status) => status !== 'REWARDED' || claim.status === 'APPROVED' || rewarded).map((status) =>
          <MenuItem key={status} value={status}>{label(status)}</MenuItem>)}
      </TextField>
      <Typography variant="body2" color="text.secondary">Review the discovery screenshots before approving. Use the original complete Discord ticket timestamp to determine reward order.</Typography>
      <TextField label="Private admin notes" multiline value={fields.adminNotes ?? ''} inputProps={{ maxLength: 5000 }}
        onChange={(e) => setFields({ ...fields, adminNotes: e.target.value })} />
      {error && <Alert severity="error">{error}</Alert>}
      <Stack direction="row" spacing={2}>
        <Button type="submit" variant="contained" disabled={busy}>Save review</Button>
        <Button onClick={close}>Close review</Button>
      </Stack>
    </Stack>
  );
}

function Claims({ event }: { event: AdminHunt }) {
  const [claims, setClaims] = useState<AdminClaim[]>();
  const [selected, setSelected] = useState<AdminClaim>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [date, setDate] = useState<Dayjs | null>(null);
  const [dateField, setDateField] = useState<'verifiedAt' | 'ticketSubmittedAt'>('verifiedAt');

  useEffect(() => {
    const controller = new AbortController();
    void huntRequest<AdminClaim[]>('/admin/events/' + event.id + '/claims', { signal: controller.signal })
      .then(setClaims).catch((reason) => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [event.id]);

  const query = search.trim().toLowerCase();
  const filterDate = date?.isValid() ? date.format('YYYY-MM-DD') : null;
  const visible = (claims ?? []).filter((claim) => (!status || claim.status === status) &&
    (!filterDate || claim[dateField]?.startsWith(filterDate)) &&
    [claim.code, claim.accountId, claim.discordUsername, claim.accountUsername].some((value) => value?.toLowerCase().includes(query)))
    .sort((a, b) => (a[dateField] ?? '\uffff').localeCompare(b[dateField] ?? '\uffff'));

  function exportClaims() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(visible, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = event.slug + '-claims.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <Stack spacing={2}>
      <Typography component="h2" variant="h5">Claims</Typography>
      <TextField label="Search claim code, username or browser ID" value={search} onChange={(e) => setSearch(e.target.value)} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField select fullWidth label="Status filter" value={status} onChange={(e) => setStatus(e.target.value)}>
          <MenuItem value="">All statuses</MenuItem>
          {claimStatuses.map((item) => <MenuItem key={item} value={item}>{label(item)}</MenuItem>)}
        </TextField>
        <TextField select fullWidth label="Sort and filter by" value={dateField}
          onChange={(e) => setDateField(e.target.value as typeof dateField)}>
          <MenuItem value="verifiedAt">Website verification</MenuItem>
          <MenuItem value="ticketSubmittedAt">Discord ticket submission</MenuItem>
        </TextField>
        <DatePicker label="Filter date (UTC)" value={date} onChange={setDate} timezone="UTC" format="DD/MM/YYYY"
          enableAccessibleFieldDOMStructure slotProps={{ field: { clearable: true }, textField: { fullWidth: true } }} />
      </Stack>
      <Button onClick={exportClaims} disabled={!visible.length} variant="outlined" sx={{ alignSelf: 'start' }}>Export filtered claims</Button>
      {error && <Alert severity="error">{error}</Alert>}
      {message && <Alert severity="success">{message}</Alert>}
      {selected && <ClaimEditor key={selected.id + selected.updatedAt} claim={selected} close={() => setSelected(undefined)} saved={(updated) => {
        setClaims((current) => current?.map((claim) => claim.id === updated.id ? updated : claim));
        setSelected(updated);
        setMessage('Claim review saved.');
      }} />}
      <TableContainer tabIndex={0} role="region" aria-label="Claim records">
        <Table size="small" sx={{ minWidth: 740 }}>
          <TableHead><TableRow>
            {['Claim code', 'Discord username', 'Website verification', 'Discord ticket submission', 'Claim status', 'Reward', 'Actions'].map((item) =>
              <TableCell key={item} scope="col">{item}</TableCell>)}
          </TableRow></TableHead>
          <TableBody>
            {visible.map((claim) => <TableRow key={claim.id}>
              <TableCell component="th" scope="row"><span>{claim.code}</span>
                <Typography variant="body2">{claim.slotId ? 'Verification code ' + (event.slots.findIndex((slot) => slot.id === claim.slotId) + 1) : 'All codes'}</Typography>
              </TableCell>
              <TableCell>{claim.discordUsername ? '@' + claim.discordUsername : claim.awaitingDiscordUsername ? 'Pending' : '—'}</TableCell>
              <TableCell>{showDate(claim.verifiedAt)}</TableCell>
              <TableCell>{showDate(claim.ticketSubmittedAt)}</TableCell>
              <TableCell>{label(claim.status)}</TableCell>
              <TableCell>{claim.rewardedAt ? 'Issued ' + showDate(claim.rewardedAt) : 'Awaiting issuance'}</TableCell>
              <TableCell><Button aria-label={'Review ' + claim.code} onClick={() => { setSelected(claim); setMessage(''); }}>Review</Button></TableCell>
            </TableRow>)}
            {!visible.length && <TableRow><TableCell colSpan={7}>{!claims && !error ? 'Loading claims…' : 'No matching claims.'}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableContainer>
    </Stack>
  );
}

export default function AdminEventsPage() {
  const user = useGetCurrentUserQuery(undefined);
  const allowed = !user.isError && (user.data?.role === 'admin' || user.data?.permissions.includes('events.manage'));
  if (user.isLoading) return <Typography role="status">Loading account…</Typography>;
  if (!allowed) return <Alert severity="error">Event management permission required.</Alert>;
  return (
    <LocalizationProvider dateAdapter={AdapterDayjs}>
      <EventManagement key={user.data?.id} />
    </LocalizationProvider>
  );
}

function EventManagement() {
  const [events, setEvents] = useState<AdminHunt[]>();
  const [id, setId] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void huntRequest<AdminHunt[]>('/admin/events', { signal: controller.signal }).then((result) => {
      setEvents(result);
      setId(result.find((item) => !item.deletedAt)?.id ?? result[0]?.id ?? '');
    }).catch((reason) => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, []);
  const event = events?.find((item) => item.id === id);

  async function deleteEvent(selected: AdminHunt) {
    if (deleting || !window.confirm('Delete “' + selected.title + '” from the public site? Its claims will be kept.')) return;
    setDeleting(true);
    setError('');
    setMessage('');
    try {
      const deleted = await huntRequest<AdminHunt>('/admin/events/' + selected.id, { method: 'DELETE' });
      setEvents((current) => current?.map((item) => item.id === deleted.id ? deleted : item));
      setMessage('Event deleted. Its claims are still available below.');
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Stack spacing={3} sx={{ width: '100%', maxWidth: 1150, mx: 'auto', px: 2, py: { xs: 4, md: 8 } }}>
      <Button component={Link} to="/admin" sx={{ alignSelf: 'start' }}>Back to Site Admin</Button>
      <Typography component="h1" variant="h3" sx={{ fontSize: { xs: '2rem', md: '3rem' } }}>Event management</Typography>
      {error && <Alert severity="error">{error}</Alert>}
      {message && <Alert severity="success">{message}</Alert>}
      {!events ? (!error && <Typography role="status">Loading events…</Typography>) : <>
        <TextField select label="Event" value={id} disabled={deleting} onChange={(e) => { setId(e.target.value); setMessage(''); }}>
          <MenuItem value="">Create an event</MenuItem>
          {events.map((item) => <MenuItem key={item.id} value={item.id}>{item.title} ({item.deletedAt ? 'Deleted' : label(item.status)})</MenuItem>)}
        </TextField>
        {event?.deletedAt ? (
          <Alert severity="info">This event was deleted on {showDate(event.deletedAt)}. Its claims can still be reviewed and exported.</Alert>
        ) : <Box sx={{ maxWidth: 760, width: '100%' }}>
          <EventEditor key={event ? event.id + event.updatedAt : 'new'} event={event} saved={(updated) => {
            setEvents((current) => [...(current ?? []).filter((item) => item.id !== updated.id), updated]);
            setId(updated.id);
            setMessage('Event saved.');
          }} />
        </Box>}
        {event && !event.deletedAt && (
          <Button color="error" variant="outlined" disabled={deleting} onClick={() => void deleteEvent(event)} sx={{ alignSelf: 'start' }}>
            {deleting ? 'Deleting…' : 'Delete event'}
          </Button>
        )}
        {event && <Claims key={event.id + event.updatedAt} event={event} />}
      </>}
    </Stack>
  );
}
