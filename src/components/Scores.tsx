import { useEffect, useState } from 'react';
import { Alert, Box, Button, Divider, Flex, Group, Modal, NumberInput, PinInput, Rating, SegmentedControl, Stack, Text } from '@mantine/core';
import { CATEGORIES, DRINK, MAX_PINT_PENCE, MAX_SCORE } from '../lib/scoring';
import type { Crawl } from './useCrawl';

type Person = { id: string; name: string };

const formatPrice = (pence: number) => `£${(pence / 100).toFixed(2)}`;

/** Pick your name and enter your PIN; or sign out if already signed in. */
export function SignInModal({
  crawl,
  participants,
  opened,
  onClose,
}: {
  crawl: Crawl;
  participants: Person[];
  opened: boolean;
  onClose: () => void;
}) {
  const [person, setPerson] = useState(participants[0]?.id ?? '');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signedIn = participants.find((p) => p.id === crawl.session?.person);

  useEffect(() => {
    if (opened) {
      setPin('');
      setError(null);
    }
  }, [opened]);

  const submit = async (value: string) => {
    setBusy(true);
    const problem = await crawl.signIn(person, value);
    setBusy(false);
    if (problem) {
      setError(problem);
      setPin('');
    } else {
      onClose();
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={<Text fw={700} size="lg">{signedIn ? 'Signed in' : 'Who are you?'}</Text>} centered>
      {signedIn ? (
        <Stack>
          <Text>
            You are signed in as <b>{signedIn.name}</b> on this phone.
          </Text>
          <Button
            variant="outline"
            color="red.9"
            onClick={() => {
              crawl.signOut();
              onClose();
            }}
          >
            Sign out
          </Button>
        </Stack>
      ) : (
        <Stack align="center">
          <SegmentedControl
            fullWidth
            w="100%"
            value={person}
            onChange={(value) => {
              setPerson(value);
              setError(null);
            }}
            data={participants.map((p) => ({ value: p.id, label: p.name }))}
          />
          <Text size="sm" c="dimmed">
            Enter your PIN
          </Text>
          <PinInput
            length={4}
            type="number"
            mask
            size="lg"
            value={pin}
            onChange={setPin}
            onComplete={submit}
            disabled={busy}
            error={!!error}
            autoFocus
            inputMode="numeric"
          />
          {error && (
            <Text size="sm" c="red">
              {error}
            </Text>
          )}
        </Stack>
      )}
    </Modal>
  );
}

/** The pint price and everyone's ratings for one pub, in the pub drawer. */
export function PubScores({
  pubId,
  crawl,
  participants,
  onSignIn,
}: {
  pubId: string;
  crawl: Crawl;
  participants: Person[];
  onSignIn: () => void;
}) {
  const { state, session } = crawl;
  const [price, setPrice] = useState<number | string>('');
  const [editingPrice, setEditingPrice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setEditingPrice(false);
    setError(null);
  }, [pubId]);

  if (!state) {
    return (
      <Text size="sm" c="dimmed">
        Pint prices and ratings aren't available right now.
      </Text>
    );
  }

  const pint = state.pints[pubId];
  const nameOf = (id: string) => participants.find((p) => p.id === id)?.name ?? id;
  const report = (problem: string | null) => setError(problem);

  const savePrice = async () => {
    const pence = Math.round(Number(price) * 100);
    if (!Number.isFinite(pence) || pence <= 0 || pence > MAX_PINT_PENCE) {
      setError('Enter the price in pounds, e.g. 4.20.');
      return;
    }
    const problem = await crawl.setPint(pubId, pence);
    report(problem);
    if (!problem) setEditingPrice(false);
  };

  return (
    <Stack gap="xs">
      <Divider />
      {!crawl.online && (
        <Text size="xs" c="orange">
          Offline — showing the last known scores.
        </Text>
      )}

      <Flex justify="space-between" align="center" gap="sm">
        <Box>
          <Text size="sm" fw={700}>
            Pint of {DRINK}
          </Text>
          {pint ? (
            <Text size="xs" c="dimmed">
              Recorded by {nameOf(pint.by)}
            </Text>
          ) : (
            <Text size="xs" c="dimmed">
              No price yet
            </Text>
          )}
        </Box>
        <Group gap="xs" wrap="nowrap">
          {pint && !editingPrice && (
            <Text fw={700} size="xl" c="red.9">
              {formatPrice(pint.pence)}
            </Text>
          )}
          {session && !editingPrice && (
            <Button
              variant="light"
              color="red.9"
              size="compact-sm"
              onClick={() => {
                setPrice(pint ? pint.pence / 100 : '');
                setEditingPrice(true);
              }}
            >
              {pint ? 'Edit' : 'Add price'}
            </Button>
          )}
        </Group>
      </Flex>
      {editingPrice && (
        <Group gap="xs" align="flex-end" wrap="nowrap">
          <NumberInput
            aria-label="Price of a pint in pounds"
            value={price}
            onChange={setPrice}
            prefix="£"
            decimalScale={2}
            fixedDecimalScale
            min={0}
            max={MAX_PINT_PENCE / 100}
            step={0.1}
            inputMode="decimal"
            hideControls
            autoFocus
            flex={1}
          />
          <Button color="red.9" onClick={savePrice}>
            Save
          </Button>
          <Button variant="default" onClick={() => setEditingPrice(false)}>
            Cancel
          </Button>
        </Group>
      )}

      <Text size="sm" fw={700} mt="xs">
        Ratings
      </Text>
      {CATEGORIES.map((category) => {
        const scores = state.ratings.filter((rating) => rating.pub === pubId && rating.category === category.id);
        const average = scores.length ? scores.reduce((sum, rating) => sum + rating.score, 0) / scores.length : null;
        return (
          <Box key={category.id}>
            <Flex justify="space-between" align="baseline">
              <Text size="sm" fw={600}>
                {category.label}
              </Text>
              <Text size="xs" c="dimmed">
                {average === null ? 'Not rated yet' : `Average ${average.toFixed(1)} / ${MAX_SCORE}`}
              </Text>
            </Flex>
            {participants.map((person) => {
              const mine = person.id === session?.person;
              const score = scores.find((rating) => rating.person === person.id)?.score ?? 0;
              return (
                <Flex key={person.id} align="center" gap="sm" mih={mine ? 34 : 24}>
                  <Text size="sm" w={72} fw={mine ? 700 : 400} c={mine ? undefined : 'dimmed'}>
                    {mine ? 'You' : person.name}
                  </Text>
                  <Rating
                    value={score}
                    count={MAX_SCORE}
                    readOnly={!mine}
                    size={mine ? 'lg' : 'sm'}
                    color="red.9"
                    onChange={async (value) => report(await crawl.setRating(pubId, category.id, value))}
                  />
                  {mine && score > 0 && (
                    <Button
                      variant="subtle"
                      color="gray"
                      size="compact-xs"
                      onClick={async () => report(await crawl.setRating(pubId, category.id, 0))}
                    >
                      Clear
                    </Button>
                  )}
                </Flex>
              );
            })}
          </Box>
        );
      })}

      {error && (
        <Alert color="red" withCloseButton onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {!session && (
        <Button variant="light" color="red.9" onClick={onSignIn}>
          Sign in to add prices and ratings
        </Button>
      )}
      <Divider />
    </Stack>
  );
}
