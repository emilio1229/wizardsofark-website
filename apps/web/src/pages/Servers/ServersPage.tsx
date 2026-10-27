import { Alert, Box, Button, Container, Grid, Stack, Typography } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import { SectionHeader } from '../../components/common/GlassPanel';
import { ServerCard, ServerCardSkeleton } from '../../components/server/ServerCard';
import { ServerStatusSummary, StatusLegend } from '../../components/server/ServerStatusSummary';
import { useServersNetwork } from '../../hooks/useApi';
import { formatRelativeTime, useRelativeClock } from '../../features/servers/utils/time';
import { woaTokens } from '../../theme/tokens';

function ServersPage(): JSX.Element {
  const { data, isLoading, isError, isFetching, dataUpdatedAt, refetch } = useServersNetwork();
  const nowMs = useRelativeClock(1000);
  const network = data?.status === 'success' ? data.data : null;
  const servers = network?.servers ?? [];
  const groups = [
    { id: 'pve', label: 'PvE', servers: servers.filter((server) => server.isPve === true) },
    { id: 'pvp', label: 'PvP', servers: servers.filter((server) => server.isPve === false) },
    { id: 'unknown-mode', label: 'Unknown mode', servers: servers.filter((server) => server.isPve == null) },
  ];
  const showStaleWarning =
    isError ||
    data?.status === 'error' ||
    (network !== null && network.masterListStatus !== 'healthy');

  const lastPollLabel = formatRelativeTime(
    network?.lastSuccessfulPoll ?? (dataUpdatedAt ? new Date(dataUpdatedAt).toISOString() : null),
    nowMs,
  );

  return (
    <Container
      maxWidth={false}
      sx={{ maxWidth: woaTokens.layout.contentMaxWidth, px: { xs: 2, md: 4 }, py: { xs: 5, md: 7 } }}
    >
      <SectionHeader
        title="OUR SERVERS"
        subtitle="Explore our ARK ASA worlds. Live status is discovered from ArkStatus."
        action={
          <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
            <StatusLegend />
            <Button
              variant="outlined"
              size="small"
              startIcon={<RefreshIcon />}
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              Refresh
            </Button>
          </Stack>
        }
      />

      {isLoading ? (
        <Typography color="text.secondary" sx={{ mb: 3 }}>
          Loading realm status…
        </Typography>
      ) : null}

      {showStaleWarning ? (
        <Alert severity="warning" sx={{ mb: 3 }}>
          Live server data temporarily unavailable.
          {network?.lastSuccessfulPoll || dataUpdatedAt
            ? ` Last successful update: ${lastPollLabel}.`
            : null}{' '}
          Showing the last known server information when available.
        </Alert>
      )     : null}

      {network ? (
        <ServerStatusSummary
          networkName={network.network}
          summary={network.summary}
          servers={servers}
          lastSuccessfulPoll={network.lastSuccessfulPoll}
          nowMs={nowMs}
        />
      ) : null}

      <Grid container spacing={2.5}>
        {isLoading
          ? Array.from({ length: 8 }).map((_, index) => (
              <Grid item xs={12} sm={6} lg={3} key={`skeleton-${index}`}>
                <ServerCardSkeleton />
              </Grid>
            ))
          : null}

        {!isLoading && servers.length === 0 ? (
          <Grid item xs={12}>
            <Box sx={{ py: 4 }}>
              <Typography color="text.secondary">
                No The Wizards Of Ark servers have been discovered yet. The monitor will add matching
                realms automatically once they appear in the ArkStatus list.
              </Typography>
            </Box>
          </Grid>
        ) : null}


      </Grid>
      {!isLoading && groups.map((group) => (
        group.label === 'Unknown mode' && group.servers.length === 0 ? null : (
          <Box component="section" id={group.id} aria-labelledby={`${group.id}-heading`} key={group.id} sx={{ mt: 4, scrollMarginTop: '112px' }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
              <Typography variant="h4" id={`${group.id}-heading`}>{group.label} Servers</Typography>
              <Typography color="text.secondary">
                {group.servers.filter((server) => server.status === 'online').reduce((sum, server) => sum + (server.players ?? 0), 0)} players online · {group.servers.length} servers
              </Typography>
            </Stack>
            <Grid container spacing={2.5}>
              {group.servers.map((server) => (
                <Grid item xs={12} sm={6} lg={3} key={server.id}>
                  <ServerCard server={server} nowMs={nowMs} />
                </Grid>
              ))}
            </Grid>
            {group.servers.length === 0 && <Typography color="text.secondary">No {group.label} servers are currently available.</Typography>}
          </Box>
        )
      ))}

    </Container>
  );
}

export default ServersPage;
