import { useEffect, useState } from 'react';
import { Alert, Badge, Box, Button, Flex, Text } from '@mantine/core';
import { formatClock, type Participant, type Stop } from '../lib/crawl';
import type { Crawl } from './useCrawl';

const clockOf = (timestamp: number) => {
  const date = new Date(timestamp);
  return formatClock(date.getHours() * 60 + date.getMinutes());
};

/** "We're here": records when the group arrived. Before that, shows the planned arrival and any warning. */
export function CheckIn({ stop, crawl, participants }: { stop: Stop; crawl: Crawl; participants: Participant[] }) {
  const [error, setError] = useState<string | null>(null);
  const visit = crawl.state?.visits[stop.pub.id];
  const nameOf = (id: string) => participants.find((p) => p.id === id)?.name ?? id;

  useEffect(() => setError(null), [stop.pub.id]);

  return (
    <Box>
      <Flex justify="space-between" align="center" gap="sm">
        <Box>
          {visit ? (
            <>
              <Text size="sm" fw={700} c="green.8">
                ✓ Arrived {clockOf(visit.at)}
              </Text>
              <Text size="xs" c="dimmed">
                Checked in by {nameOf(visit.by)}
              </Text>
            </>
          ) : (
            <>
              <Text size="sm" fw={700}>
                Stop {stop.number} · planned arrival {formatClock(stop.arrive)}
              </Text>
              {stop.walk !== null && (
                <Text size="xs" c="dimmed">
                  {stop.walk} min walk from the previous pub
                </Text>
              )}
            </>
          )}
        </Box>
        {crawl.session &&
          (visit ? (
            <Button
              variant="subtle"
              color="gray"
              size="compact-sm"
              onClick={async () => setError(await crawl.change({ type: 'visit', pub: stop.pub.id, visited: false, at: 0 }))}
            >
              Undo
            </Button>
          ) : (
            <Button
              color="green.8"
              onClick={async () =>
                setError(await crawl.change({ type: 'visit', pub: stop.pub.id, visited: true, at: Date.now() }))
              }
            >
              We're here
            </Button>
          ))}
      </Flex>
      {stop.warning && (
        <Badge color="orange" variant="filled" mt={6} style={{ textTransform: 'none' }}>
          {stop.warning}
        </Badge>
      )}
      {error && (
        <Alert color="red" mt="xs" withCloseButton onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
    </Box>
  );
}
