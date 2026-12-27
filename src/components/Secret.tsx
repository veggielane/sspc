import { useEffect, useState } from 'react';
import { Box, Button, Group, Rating, Stack, Text, Textarea } from '@mantine/core';
import { MAX_NOTE_LENGTH, MAX_SCORE, SECRET_RATERS, SECRET_TARGET, type SecretRating } from '../lib/scoring';
import type { Participant } from '../lib/crawl';
import type { Session } from './useCrawl';

/**
 * The raters' secret verdict on the target (see SECRET_RATERS in lib/scoring.ts) in one pub.
 * Renders nothing for anyone else. These never travel with the shared crawl state: they are
 * fetched from POST /api/secret, which only answers the raters. Needs a connection.
 */
export function SecretRatings({
  pubId,
  session,
  participants,
}: {
  pubId: string;
  session: Session | null;
  participants: Participant[];
}) {
  const allowed = !!session && SECRET_RATERS.includes(session.person);
  const [ratings, setRatings] = useState<SecretRating[] | null>(null);
  const [score, setScore] = useState(0);
  const [comment, setComment] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const send = async (set?: { pub: string; score: number; comment: string }): Promise<SecretRating[] | null> => {
    try {
      const response = await fetch('/api/secret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...session, set }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      return data.ratings;
    } catch (problem) {
      setMessage(problem instanceof Error && problem.message && !(problem instanceof TypeError) ? problem.message : 'No connection: try again when you have signal.');
      return null;
    }
  };

  /** `keepMine` leaves the form alone, so a background refresh never overwrites what is being typed. */
  const show = (next: SecretRating[], keepMine = false) => {
    setRatings(next);
    if (keepMine) return;
    const mine = next.find((rating) => rating.pub === pubId && rating.person === session?.person);
    setScore(mine?.score ?? 0);
    setComment(mine?.comment ?? '');
    setDirty(false);
  };

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    setRatings(null);
    setMessage(null);
    void send().then((next) => {
      if (next && !cancelled) show(next);
    });
    // Pick up the other rater's verdict while the drawer is open.
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void send().then((next) => {
        if (next && !cancelled) {
          show(next, true);
          setMessage(null);
        }
      });
    }, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pubId, allowed, session?.person]);

  if (!allowed) return null;

  const target = participants.find((person) => person.id === SECRET_TARGET)?.name ?? SECRET_TARGET;
  // The other raters, whether or not they have said anything yet.
  const others = SECRET_RATERS.filter((id) => id !== session!.person).map((id) => ({
    id,
    name: participants.find((person) => person.id === id)?.name ?? id,
    rating: (ratings ?? []).find((rating) => rating.pub === pubId && rating.person === id),
  }));

  const save = async () => {
    setBusy(true);
    setMessage(null);
    const next = await send({ pub: pubId, score, comment });
    setBusy(false);
    if (next) {
      show(next);
      setMessage('Saved.');
    }
  };

  return (
    <Stack gap="xs" mt="xs">
      <Box>
        <Text size="sm" fw={700}>
          🤫 Rate {target}
        </Text>
        <Text size="xs" c="dimmed">
          {target} can't see this.
        </Text>
      </Box>
      <Rating
        value={score}
        count={MAX_SCORE}
        size="lg"
        color="red.9"
        onChange={(value) => {
          setScore(value);
          setDirty(true);
        }}
      />
      <Textarea
        aria-label={`Your secret comment about ${target} in this pub`}
        placeholder={`How was ${target} in this pub?`}
        value={comment}
        onChange={(event) => {
          setComment(event.currentTarget.value);
          setDirty(true);
        }}
        maxLength={MAX_NOTE_LENGTH}
        autosize
        minRows={2}
      />
      <Group gap="xs">
        <Button color="red.9" onClick={save} loading={busy} disabled={!dirty || ratings === null}>
          Save
        </Button>
        {(score > 0 || comment) && (
          <Button
            variant="default"
            onClick={() => {
              setScore(0);
              setComment('');
              setDirty(true);
            }}
          >
            Clear
          </Button>
        )}
        {message && (
          <Text size="xs" c="dimmed">
            {message}
          </Text>
        )}
      </Group>
      {ratings !== null &&
        others.map(({ id, name, rating }) => (
          <Box key={id}>
            <Group gap="sm">
              <Text size="sm" fw={700}>
                {name}
              </Text>
              {rating && rating.score > 0 ? (
                <Rating value={rating.score} count={MAX_SCORE} readOnly size="sm" color="red.9" />
              ) : (
                <Text size="xs" c="dimmed">
                  {rating ? 'No score' : `Hasn't rated ${target} here yet`}
                </Text>
              )}
            </Group>
            {rating?.comment && (
              <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {rating.comment}
              </Text>
            )}
          </Box>
        ))}
    </Stack>
  );
}
