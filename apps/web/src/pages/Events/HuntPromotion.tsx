import { Card, CardActionArea, CardContent, Stack, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import { huntSlug, useHunts } from '../../api/hunts';

export default function HuntPromotion({ archive = false }: { archive?: boolean }) {
  const result = useHunts('/events', 30_000);
  const events = result?.data?.filter((event) => archive || (event.slug === huntSlug && event.status === 'ACTIVE'));
  if (!events?.length) return null;

  return (
    <Stack spacing={2} sx={{ mb: 2 }}>
      {events.map((event) => (
        <Card key={event.slug} sx={{ border: '1px solid #8e6aca', background: 'linear-gradient(120deg, #211437, #101326)' }}>
          <CardActionArea component={Link} to={'/events/' + event.slug}>
            <CardContent>
              <Typography component="h2" variant="h5">{event.title}</Typography>
              <Typography color="text.secondary">{event.chapter}</Typography>
            </CardContent>
          </CardActionArea>
        </Card>
      ))}
    </Stack>
  );
}
