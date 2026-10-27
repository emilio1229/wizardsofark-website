import { Box, ButtonBase, Grid, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import type { LiveServer, NetworkSummary } from '../../features/servers/types/liveServers';
import { GlassPanel, StatusDot } from '../common/GlassPanel';
import { getStatusColour } from '../../utils/format';
import { woaTokens } from '../../theme/tokens';
import { formatRelativeTime } from '../../features/servers/utils/time';

type ServerStatusSummaryProps = {
  networkName: string;
  summary: NetworkSummary;
  servers: LiveServer[];
  lastSuccessfulPoll: string | null;
  nowMs?: number;
};

export function ServerStatusSummary({
  networkName,
  summary,
  servers,
  lastSuccessfulPoll,
  nowMs = Date.now(),
}: ServerStatusSummaryProps): JSX.Element {
  const statusCards = [
    { label: 'Online', value: summary.online, colour: woaTokens.colours.status.online },
    { label: 'Restarting', value: summary.restarting, colour: woaTokens.colours.status.restarting },
    {
      label: 'Possibly Updating',
      value: summary.possiblyUpdating,
      colour: woaTokens.colours.status.possiblyUpdating,
    },
    { label: 'Offline', value: summary.offline, colour: woaTokens.colours.status.offline },
  ];
  const playerCards = [
    { label: 'Total Players Online', value: summary.currentPlayers, colour: woaTokens.colours.primary.main },
    ...[
      { label: 'PvE Players Online', isPve: true, href: '#pve', colour: woaTokens.colours.secondary.main },
      { label: 'PvP Players Online', isPve: false, href: '#pvp', colour: woaTokens.colours.status.warning },
    ].map(({ isPve, ...card }) => ({
      ...card,
      value: servers.filter((server) => server.isPve === isPve && server.status === 'online')
        .reduce((sum, server) => sum + (server.players ?? 0), 0),
    })),
  ];

  return (
    <Box sx={{ mb: 3 }}>
      <Stack spacing={0.75} sx={{ mb: 2.5 }}>
        <Typography variant="h4" sx={{ color: 'text.primary' }}>
          {networkName}
        </Typography>
        <Typography variant="body1" color="text.secondary">
          ARK: Survival Ascended Server Network
        </Typography>
        <Typography variant="body2" color="text.muted">
          Last updated {formatRelativeTime(lastSuccessfulPoll, nowMs)} · {summary.totalServers} realms
        </Typography>
      </Stack>

      <Stack spacing={2}>
        {[playerCards, statusCards].map((cards, row) => (
          <Grid container spacing={{ xs: 1, sm: 2 }} key={row}>
        {cards.map((card) => {
          const panel = (
            <GlassPanel sx={{ py: 2, px: { xs: 1.25, sm: 3 }, height: '100%', width: '100%' }}>
              <Stack spacing={1}>
                <StatusDot colour={card.colour} />
                <Typography variant="h4" sx={{ color: card.colour }}>
                  {card.value}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ fontSize: { xs: '0.7rem', sm: '0.875rem' }, overflowWrap: 'anywhere' }}>
                  {card.label}
                </Typography>
              </Stack>
            </GlassPanel>
          );
          return (
            <Grid item xs={row === 0 ? 4 : 3} key={card.label}>
              {'href' in card ? (
                <ButtonBase
                  href={card.href}
                  aria-label={`View ${card.label.startsWith('PvE') ? 'PvE' : 'PvP'} servers`}
                  sx={{
                    width: '100%',
                    height: '100%',
                    textAlign: 'left',
                    borderRadius: `${woaTokens.radius.md}px`,
                    '&:hover > div': { borderColor: card.colour, bgcolor: alpha(card.colour, 0.12) },
                    '&.Mui-focusVisible': { outline: `2px solid ${card.colour}`, outlineOffset: 3 },
                  }}
                >
                  {panel}
                </ButtonBase>
              ) : panel}
            </Grid>
          );
        })}

          </Grid>
        ))}
      </Stack>
    </Box>
  );
}

export function StatusLegend(): JSX.Element {
  const items = [
    { label: 'Online', colour: getStatusColour('online') },
    { label: 'Restarting', colour: getStatusColour('restarting') },
    { label: 'Possibly Updating', colour: getStatusColour('possibly_updating') },
    { label: 'Offline', colour: getStatusColour('offline') },
  ];

  return (
    <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
      {items.map((item) => (
        <StatusDot key={item.label} colour={item.colour} label={item.label} />
      ))}
    </Stack>
  );
}
