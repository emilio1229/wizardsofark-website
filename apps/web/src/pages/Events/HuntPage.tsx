import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Box, Button, Container, Divider, LinearProgress, Stack, TextField, Typography } from '@mui/material';
import { useParams } from 'react-router-dom';
import { huntRequest, HuntRequestError, witnessLabels, type Claim, type Hunt } from '../../api/hunts';


const allowed = /^[A-Z0-9-]{1,32}$/;
function ClaimPanel({ claim, legacy }: { claim: Claim; legacy: boolean }) {
  const [feedback, setFeedback] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(claim.code);
      setFeedback('Claim code copied.');
    } catch {
      setFeedback('Select and copy the claim code manually.');
    }
  }
  return (
    <Stack spacing={2}>
      <Typography ref={heading} tabIndex={-1} component="h2" variant="h4">{legacy ? 'The Familiar Has Been Found' : 'Reward claimed'}</Typography>
      <Typography>Correct answer! Your discovery has been recorded by the Wizard Council.</Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
        <Typography component="code" sx={{ fontFamily: 'monospace', fontSize: 'clamp(1.1rem, 4vw, 1.65rem)', color: '#a9f3ff' }}>{claim.code}</Typography>
        <Button variant="outlined" onClick={copy}>Copy claim code</Button>
      </Stack>
      <Typography role="status">{feedback}</Typography>
      <Typography component="h3" variant="h5">Claim your reward</Typography>
      <Box component="ol" sx={{ pl: 3, m: 0, '& li': { mb: 1 } }}>
        <li>Copy your unique claim code.</li>
        <li>Open a private support ticket in the WoA Discord.</li>
        <li>Include your claim code, character name, tribe name and screenshots of your discoveries.</li>
        <li>Await verification by the Wizard Council.</li>
      </Box>
      <Button variant="contained" href={claim.ticketUrl} sx={{ alignSelf: 'start' }}>Open Discord Ticket</Button>
      <Typography color="text.secondary">Copy your claim code now and keep it private. It is shown only here, after your successful submission. Successful code verification does not guarantee a reward until your evidence has been reviewed by an administrator.</Typography>
    </Stack>
  );
}

function DiscordUsernameForm({ path, onClaim, onUnavailable }: {
  path: string;
  onClaim: (claim: Claim) => void;
  onUnavailable: () => void;
}) {
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const normalized = username.trim().replace(/^@/, '').toLowerCase();
  const valid = /^[a-z0-9._]{2,32}$/.test(normalized);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError('');
    try {
      onClaim(await huntRequest<Claim>(path + '/claim', {
        method: 'POST', body: JSON.stringify({ discordUsername: normalized }),
      }));
    } catch (reason) {
      if (reason instanceof HuntRequestError && reason.status === 404) onUnavailable();
      else setError('Your Discord username could not be saved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack component="form" onSubmit={submit} spacing={2}>
      <Typography component="h2" variant="h4">Answer verified</Typography>
      <Typography>Your answer is correct. Enter your Discord username to receive your claim code.</Typography>
      <TextField label="Discord username" required autoFocus autoComplete="off" value={username}
        onChange={(event) => setUsername(event.target.value)} inputProps={{ maxLength: 64, spellCheck: false }}
        helperText="Use the username on your Discord profile. You can include the @." />
      {error && <Alert severity="error">{error}</Alert>}
      <Button type="submit" variant="contained" sx={{ alignSelf: 'start' }} disabled={!valid || busy}>
        {busy ? 'Saving…' : 'Submit Discord Username'}
      </Button>
    </Stack>
  );
}

export default function HuntPage() {
  const { slug = '' } = useParams();
  return <HuntChapter key={slug} slug={slug} />;
}

function HuntChapter({ slug }: { slug: string }) {
  const path = '/events/' + encodeURIComponent(slug);
  const [event, setEvent] = useState<Hunt>();
  const [loadError, setLoadError] = useState('');
  const individual = event?.verificationMode === 'INDIVIDUAL';
  const inputCount = individual ? 1 : event?.codeCount ?? 0;
  const [codes, setCodes] = useState<string[]>([]);
  useEffect(() => setCodes(Array(inputCount).fill('')), [inputCount, individual]);
  const [needsDiscordUsername, setNeedsDiscordUsername] = useState(false);
  const [claim, setClaim] = useState<Claim | null>(null);
  const [browserReady, setBrowserReady] = useState(false);
  const [error, setError] = useState('');
  const [browserError, setBrowserError] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const load = () => huntRequest<Hunt>(path, { signal: controller.signal }).then((data) => {
      setEvent(data);
      setLoadError('');
    }).catch((reason) => {
      if (!controller.signal.aborted) {
        if (reason instanceof HuntRequestError && reason.status === 404) setEvent(undefined);
        setLoadError(reason instanceof HuntRequestError && reason.status === 404 ? 'This event is unavailable.' : 'The event could not be loaded. Retrying shortly.');
      }
    });
    void load();
    const timer = window.setInterval(load, 15_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [path]);
  const eventActive = event?.status === 'ACTIVE';
  const published = !!event;
  useEffect(() => {
    if (!published) return;
    const controller = new AbortController();
    void huntRequest<{ needsDiscordUsername: boolean }>(path + '/browser', { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.needsDiscordUsername) setNeedsDiscordUsername(true);
        setBrowserReady(true);
        setBrowserError(false);
      })
      .catch(() => { if (!controller.signal.aborted) setBrowserError(true); });
    return () => controller.abort();
  }, [eventActive, published, path]);
  useEffect(() => {
    if (!retryAt) return;
    const timer = window.setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= retryAt) setRetryAt(0);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!browserReady || busy || retryAt || codes.length !== inputCount || !codes.every((code) => allowed.test(code.trim()))) return;
    setBusy(true);
    setError('');
    try {
      await huntRequest(path + '/verify', { method: 'POST', body: JSON.stringify({ codes }) });
      setNeedsDiscordUsername(true);
      setBrowserError(false);
      setCodes(Array(inputCount).fill(''));
      void huntRequest<Hunt>(path).then(setEvent).catch(() => undefined);
    } catch (reason) {
      if (reason instanceof HuntRequestError && reason.status === 429) {
        const time = Date.now();
        setNow(time);
        setRetryAt(time + reason.retryAfter * 1000);
      } else if (reason instanceof HuntRequestError && reason.status === 422) {
        setError('incorrect');
      } else if (reason instanceof HuntRequestError && reason.status === 409) {
        setError(reason.message);
        void huntRequest<{ needsDiscordUsername: boolean }>(path + '/browser')
          .then((result) => { if (result.needsDiscordUsername) setNeedsDiscordUsername(true); })
          .catch(() => undefined);
        try {
          setEvent(await huntRequest<Hunt>(path));
        } catch {
          setError('The event is no longer accepting submissions. Reload the page for the latest status.');
        }
      } else {
        setError(reason instanceof HuntRequestError && reason.status === 400
          ? 'Allow cookies for this site and reload the event page.'
          : 'Verification is unavailable. Try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (!event) return <Container sx={{ py: 8 }}><Typography role="status">{loadError || 'Loading event…'}</Typography></Container>;

  const remaining = Math.max(0, event.totalRewards - event.claimed);
  return (
    <Box sx={{
      background: 'radial-gradient(ellipse at 50% 4%, #302044 0%, #151025 38%, #0b0914 78%)',
      flex: 1, width: '100%', py: { xs: 5, md: 8 },
    }}>
      <Container maxWidth="md">
        <Stack spacing={4}>
          <Stack component="header" spacing={1.5} alignItems="center" textAlign="center">
            <Box aria-hidden="true" sx={{
              width: 44, height: 44, mb: 2, border: '1px solid #aa86ec', transform: 'rotate(45deg)',
              boxShadow: '0 0 24px #aa86ec55', display: 'grid', placeItems: 'center', color: '#b0f3fb',
              '& span': { transform: 'rotate(-45deg)' },
              '@media (prefers-reduced-motion: no-preference)': {
                animation: 'hunt-glow 6s ease-in-out infinite',
                '@keyframes hunt-glow': { '50%': { boxShadow: '0 0 38px #aa86ec88' } },
              },
            }}><span>✦</span></Box>
            <Typography component="h1" variant="h2" sx={{ fontSize: { xs: '2.25rem', md: '3.6rem' } }}>{event.title}</Typography>
            <Typography color="#bfb1f4" variant="h6" component="p">{event.chapter}</Typography>
            <Typography sx={{ whiteSpace: 'pre-line', maxWidth: 630 }}>{event.description}</Typography>
          </Stack>

          {loadError && <Alert severity="warning">{loadError}</Alert>}
          <Stack component="section" aria-labelledby="hunt-inscription" spacing={2} sx={{
            textAlign: 'center', p: { xs: 2, sm: 4 }, border: '1px solid #6f578e',
            background: 'linear-gradient(145deg, #231730, #111222)', borderRadius: 2,
          }}>
            <Typography id="hunt-inscription" variant="h4" component="h2">The Inscription</Typography>
            <Typography component="blockquote" sx={{ m: 0, whiteSpace: 'pre-wrap', fontFamily: 'Georgia, serif', fontSize: '1.15rem', lineHeight: 1.75 }}>
              {event.riddle}
            </Typography>
          </Stack>

          {individual && <Stack spacing={1} role="status">
            <Typography>Event status · {event.status}</Typography>
            <Typography>{event.totalRewards} total rewards · {event.claimed} claimed · {remaining} remaining</Typography>
            <LinearProgress variant="determinate" aria-label="Rewards claimed"
              value={100 * event.claimed / event.totalRewards} />
          </Stack>}
          {!claim && !needsDiscordUsername && (event.completed || !remaining) && (
            <Alert severity="info"><strong>{event.completed ? 'This event has already been completed.' : 'No rewards remaining.'}</strong><br />All rewards have been claimed.</Alert>
          )}
          {!claim && !event.completed && ['CLOSED', 'ARCHIVED'].includes(event.status) && (
            <Alert severity="info"><strong>{event.legacy ? 'The familiar has returned to the shadows.' : 'This event has ended.'}</strong><br />This chapter has concluded. Thank you to everyone who explored the realms.</Alert>
          )}
          {browserError && !claim && eventActive && <Alert severity="warning">Verification could not be prepared. Reload the page to try again.</Alert>}
          {claim ? <Stack spacing={2}>
            <ClaimPanel claim={claim} legacy={event.legacy} />
            {eventActive && remaining > 0 && event.maximumClaimsPerPlayer > 1 &&
              <Button onClick={() => { setClaim(null); setNeedsDiscordUsername(false); }}>I saved my claim code · Enter another answer</Button>}
          </Stack> : needsDiscordUsername ? (
            <DiscordUsernameForm path={path} onClaim={setClaim} onUnavailable={() => {
              setNeedsDiscordUsername(false);
              void huntRequest<Hunt>(path).then(setEvent).catch(() => undefined);
            }} />
          ) : event.status === 'ACTIVE' && remaining > 0 ? (
            <Stack component="form" onSubmit={submit} spacing={2}>
              <Typography component="h2" variant="h4">{inputCount === 1 ? 'Enter your answer' : 'Enter the sacred codes'}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: inputCount === 1 ? '1fr' : 'repeat(2, minmax(0, 1fr))' }, gap: 2 }}>
                {codes.map((_, index) => (
                  <TextField key={index} id={'sacred-code-' + index} label={event.legacy ? witnessLabels[index] : individual ? 'Verification code' : 'Verification code ' + (index + 1)} value={codes[index]} required autoComplete="off"
                    inputProps={{ maxLength: 64, spellCheck: false, autoCapitalize: 'characters' }}
                    error={Boolean(codes[index].trim()) && !allowed.test(codes[index].trim())}
                    helperText={Boolean(codes[index].trim()) && !allowed.test(codes[index].trim()) ? 'Use up to 32 letters, numbers or hyphens.' : undefined}
                    onChange={(change) => setCodes((current) => current.map((code, i) => i === index ? change.target.value.toUpperCase() : code))}
                    onBlur={() => setCodes((current) => current.map((code, i) => i === index ? code.trim() : code))} />
                ))}
              </Box>
              {error && <Alert severity="error">{error === 'incorrect' ? <><strong>The seal remains unbroken.</strong><br />Incorrect answer. Review your discoveries and try again.</> : error}</Alert>}
              {retryAt > 0 && <Alert severity="warning">Too many attempts. <span aria-live="off">Try again in {Math.max(0, Math.ceil((retryAt - now) / 1000))} seconds.</span></Alert>}
              <Button type="submit" variant="contained" sx={{ alignSelf: 'start' }} disabled={!browserReady || busy || retryAt > 0 || codes.length !== inputCount || !codes.every((code) => allowed.test(code.trim()))}>
                {busy ? 'Validating…' : event.legacy ? 'Validate Sacred Codes' : 'Submit Answer'}
              </Button>
            </Stack>
          ) : event.status === 'SCHEDULED' ? (
            <Alert severity="info">The hunt {event.startsAt ? 'opens ' + new Date(event.startsAt).toLocaleString(undefined, { timeZone: 'UTC', dateStyle: 'long', timeStyle: 'short', hourCycle: 'h23' }) + ' UTC' : 'is coming soon'}.</Alert>
          ) : null}
          <Divider />
          {event.reward && <Stack spacing={1}><Typography component="h2" variant="h5">Reward</Typography><Typography>{event.reward}</Typography></Stack>}
          <Stack component="section" aria-labelledby="hunt-rules" spacing={1}>
            <Typography id="hunt-rules" component="h2" variant="h5">Event rules</Typography>
            <Box component="ul" sx={{ pl: 3, '& li': { mb: 0.75 } }}>{event.rules.map((rule, index) => <li key={index}>{rule}</li>)}</Box>
          </Stack>
        </Stack>
      </Container>
    </Box>
  );
}
