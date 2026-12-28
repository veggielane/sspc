import { useEffect, useState } from 'react';
import { Alert, Badge, Box, Button, Flex, Group, Text, TextInput } from '@mantine/core';
import { formatClock, type Participant, type Stop } from '../lib/crawl';
import type { Crawl } from './useCrawl';

const clockOf = (timestamp: number) => {
  const date = new Date(timestamp);
  return formatClock(date.getHours() * 60 + date.getMinutes());
};

/**
 * "We're here": records when the group arrived. Before that, shows the planned arrival and any warning.
 * The arrival time can be corrected afterwards, for pubs done out of order or logged late.
 */
export function CheckIn({ stop, crawl, participants }: { stop: Stop; crawl: Crawl; participants: Participant[] }) {
  const [error, setError] = useState<string | null>(null);
  const visit = crawl.state?.visits[stop.pub.id];
  const nameOf = (id: string) => participants.find((p) => p.id === id)?.name ?? id;

  const [editing, setEditing] = useState(false);
  const [time, setTime] = useState('');

  useEffect(() => {
    setError(null);
    setEditing(false);
  }, [stop.pub.id]);

  /** Moves the check-in to another time on the same day it was made. */
  const saveTime = async () => {
    const match = /^(\d{2}):(\d{2})$/.exec(time);
    if (!visit || !match) return setError('Enter a time like 15:30.');
    const at = new Date(visit.at);
    at.setHours(Number(match[1]), Number(match[2]), 0, 0);
    if (at.getTime() > Date.now()) return setError("That time hasn't happened yet.");
    const problem = await crawl.change({ type: 'visit', pub: stop.pub.id, visited: true, at: at.getTime() });
    setError(problem);
    if (!problem) setEditing(false);
  };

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
            <Group gap={4} wrap="nowrap">
              <Button
                variant="subtle"
                color="gray"
                size="compact-sm"
                onClick={() => {
                  const at = new Date(visit.at);
                  setTime(`${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`);
                  setEditing(true);
                }}
              >
                Change time
              </Button>
              <Button
                variant="subtle"
                color="gray"
                size="compact-sm"
                onClick={async () => setError(await crawl.change({ type: 'visit', pub: stop.pub.id, visited: false, at: 0 }))}
              >
                Undo
              </Button>
            </Group>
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
      {editing && visit && (
        <Group gap="xs" mt="xs" align="flex-end" wrap="nowrap">
          <TextInput
            type="time"
            aria-label="When you arrived"
            value={time}
            onChange={(event) => setTime(event.currentTarget.value)}
            flex={1}
          />
          <Button color="green.8" onClick={saveTime}>
            Save
          </Button>
          <Button variant="default" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </Group>
      )}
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
