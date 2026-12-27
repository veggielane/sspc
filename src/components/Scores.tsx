import { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Flex,
  Group,
  Modal,
  NumberInput,
  PinInput,
  Rating,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  UnstyledButton,
} from '@mantine/core';
import { CAN_RECORD_FOR_OTHERS, CATEGORIES, DRINK, MAX_HALVES, MAX_NOTE_LENGTH, MAX_PINT_PENCE, MAX_SCORE, MAX_TOILET_TRIPS } from '../lib/scoring';
import { formatPrice, pubScore, type Participant } from '../lib/crawl';
import { SecretRatings } from './Secret';
import type { Crawl } from './useCrawl';

/** Pick your name and enter the PIN; or sign out if already signed in. */
export function SignInModal({
  crawl,
  participants,
  opened,
  onClose,
}: {
  crawl: Crawl;
  participants: Participant[];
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
            Enter the PIN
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

/** Pubs ranked by overall score, or by the price of a pint. Tap a pub to open it. */
export function LeaderboardModal({
  crawl,
  pubs,
  opened,
  onClose,
  onSelect,
}: {
  crawl: Crawl;
  pubs: { id: string; name: string }[];
  opened: boolean;
  onClose: () => void;
  onSelect: (pubId: string) => void;
}) {
  const [by, setBy] = useState<'score' | 'price'>('score');
  const { state } = crawl;

  const rows = pubs.map((pub) => ({
    pub,
    score: state ? pubScore(state, pub.id) : null,
    pence: state?.pints[pub.id]?.pence ?? null,
  }));
  // Best score first, or cheapest pint first; pubs with nothing recorded go last, in crawl order.
  const value = (row: (typeof rows)[number]) => (by === 'score' ? (row.score ? -row.score.score : null) : row.pence);
  const ranked = rows.filter((row) => value(row) !== null).sort((a, b) => value(a)! - value(b)!);
  const unranked = rows.filter((row) => value(row) === null);

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={<Text fw={700} size="lg">Leaderboard{state ? ` ${state.year}` : ''}</Text>}
      centered
    >
      <Stack gap="sm">
        <SegmentedControl
          fullWidth
          value={by}
          onChange={(next) => setBy(next as 'score' | 'price')}
          data={[
            { value: 'score', label: 'Best pub' },
            { value: 'price', label: 'Cheapest pint' },
          ]}
        />
        {!state && (
          <Text size="sm" c="dimmed">
            Scores aren't available right now.
          </Text>
        )}
        {state && ranked.length === 0 && (
          <Text size="sm" c="dimmed">
            {by === 'score' ? 'No pubs have been rated yet.' : 'No pint prices have been recorded yet.'}
          </Text>
        )}
        <Box>
          {ranked.map((row, index) => {
            // Equal values share a position.
            const position = ranked.findIndex((other) => value(other) === value(row)) + 1;
            return (
              <UnstyledButton key={row.pub.id} onClick={() => onSelect(row.pub.id)} w="100%" py={6}>
                <Flex align="center" gap="sm">
                  <Text fw={700} w={28} ta="right" c={position === 1 ? 'red.9' : 'dimmed'}>
                    {position}
                  </Text>
                  <Box flex={1} miw={0}>
                    <Text size="sm" fw={600} truncate>
                      {row.pub.name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {by === 'score'
                        ? `${row.score!.ratings} rating${row.score!.ratings === 1 ? '' : 's'}${row.pence ? ` · pint ${formatPrice(row.pence)}` : ''}`
                        : row.score
                          ? `Score ${row.score.score.toFixed(1)} / ${MAX_SCORE}`
                          : 'Not rated yet'}
                    </Text>
                  </Box>
                  <Text fw={700} size="lg" c={index === 0 ? 'red.9' : undefined}>
                    {by === 'score' ? row.score!.score.toFixed(1) : formatPrice(row.pence!)}
                  </Text>
                </Flex>
              </UnstyledButton>
            );
          })}
        </Box>
        {state && unranked.length > 0 && ranked.length > 0 && (
          <Text size="xs" c="dimmed">
            {by === 'score' ? 'Not rated yet' : 'No price yet'}: {unranked.map((row) => row.pub.name).join(', ')}.
          </Text>
        )}
        {by === 'score' && (
          <Text size="xs" c="dimmed">
            A pub's score is the average of its {CATEGORIES.map((category) => category.label.toLowerCase()).join(', ')} averages, out of {MAX_SCORE}.
          </Text>
        )}
      </Stack>
    </Modal>
  );
}

/** The pint price, everyone's ratings and everyone's notes for one pub, in the pub drawer. */
export function PubScores({
  pubId,
  crawl,
  participants,
}: {
  pubId: string;
  crawl: Crawl;
  participants: Participant[];
}) {
  const { state, session } = crawl;
  const [price, setPrice] = useState<number | string>('');
  const [editingPrice, setEditingPrice] = useState(false);
  const [note, setNote] = useState('');
  const [editingNote, setEditingNote] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setEditingPrice(false);
    setEditingNote(false);
    setError(null);
  }, [pubId]);

  if (!state) return null;

  const pint = state.pints[pubId];
  const overall = pubScore(state, pubId);
  const notes = state.notes.filter((candidate) => candidate.pub === pubId);
  const myNote = notes.find((candidate) => candidate.person === session?.person)?.text ?? '';
  const nameOf = (id: string) => participants.find((p) => p.id === id)?.name ?? id;
  /** Some people can log half pints and toilet trips for everyone. */
  const forOthers = !!session && CAN_RECORD_FOR_OTHERS.includes(session.person);
  const tripsOf = (person: string) =>
    (state.toilets ?? []).find((entry) => entry.pub === pubId && entry.person === person)?.trips ?? 0;
  const myTrips = session ? tripsOf(session.person) : 0;
  const setTrips = async (next: number, who?: string) =>
    setError(await crawl.change({ type: 'toilet', pub: pubId, trips: next, ...(who && who !== session?.person ? { for: who } : {}) }));

  const savePrice = async () => {
    const pence = Math.round(Number(price) * 100);
    if (!Number.isFinite(pence) || pence <= 0 || pence > MAX_PINT_PENCE) {
      setError('Enter the price in pounds, e.g. 4.20.');
      return;
    }
    const problem = await crawl.change({ type: 'pint', pub: pubId, pence });
    setError(problem);
    if (!problem) setEditingPrice(false);
  };

  const saveNote = async () => {
    const problem = await crawl.change({ type: 'note', pub: pubId, text: note });
    setError(problem);
    if (!problem) setEditingNote(false);
  };

  return (
    <Stack gap="xs">
      <Flex justify="space-between" align="center" gap="sm">
        <Box>
          <Text size="sm" fw={700}>
            Pint of {DRINK}
          </Text>
          <Text size="xs" c="dimmed">
            {pint ? `Recorded by ${nameOf(pint.by)}` : 'No price yet'}
          </Text>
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
              color="red"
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
        Half pints
      </Text>
      {participants.map((person) => {
        const mine = person.id === session?.person;
        const halves = (state.drinks ?? []).find((drink) => drink.pub === pubId && drink.person === person.id)?.halves ?? 0;
        const editable = mine || forOthers;
        const set = async (next: number) =>
          setError(await crawl.change({ type: 'halves', pub: pubId, halves: next, ...(mine ? {} : { for: person.id }) }));
        return (
          <Flex key={person.id} align="center" gap="sm" mih={editable ? 40 : 24}>
            <Text size="sm" w={72} fw={mine ? 700 : 400} c={mine ? undefined : 'dimmed'}>
              {mine ? 'You' : person.name}
            </Text>
            {editable && (
              <ActionIcon variant="default" size="lg" radius="xl" aria-label={`One fewer half pint for ${person.name}`} disabled={halves === 0} onClick={() => set(halves - 1)}>
                −
              </ActionIcon>
            )}
            <Text size={editable ? 'lg' : 'sm'} fw={700} miw={editable ? 28 : undefined} ta="center" c={halves ? undefined : 'dimmed'}>
              {halves}
            </Text>
            {editable && (
              <ActionIcon variant="filled" color="red.9" size="lg" radius="xl" aria-label={`One more half pint for ${person.name}`} disabled={halves >= MAX_HALVES} onClick={() => set(halves + 1)}>
                +
              </ActionIcon>
            )}
            {halves > 0 && (
              <Text size="xs" c="dimmed">
                = {halves / 2} {halves === 2 ? 'pint' : 'pints'}
              </Text>
            )}
          </Flex>
        );
      })}

      <Flex justify="space-between" align="center" mt="xs">
        <Text size="sm" fw={700}>
          Ratings
        </Text>
        {overall && (
          <Text size="sm">
            Overall{' '}
            <Text span fw={700} size="xl" c="red.9">
              {overall.score.toFixed(1)}
            </Text>{' '}
            / {MAX_SCORE}
          </Text>
        )}
      </Flex>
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
                    onChange={async (value) =>
                      setError(await crawl.change({ type: 'rating', pub: pubId, category: category.id, score: value }))
                    }
                  />
                  {mine && score > 0 && (
                    <Button
                      variant="subtle"
                      color="gray"
                      size="compact-xs"
                      onClick={async () =>
                        setError(await crawl.change({ type: 'rating', pub: pubId, category: category.id, score: 0 }))
                      }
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

      <Text size="sm" fw={700} mt="xs">
        Toilet trips
      </Text>
      {forOthers ? (
        participants
          .filter((person) => person.id !== session?.person)
          .map((person) => {
            const trips = tripsOf(person.id);
            return (
              <Flex key={person.id} align="center" gap="sm" mih={40}>
                <Text size="sm" w={72} c="dimmed">
                  {person.name}
                </Text>
                <ActionIcon variant="default" size="lg" radius="xl" aria-label={`One fewer toilet trip for ${person.name}`} disabled={trips === 0} onClick={() => setTrips(trips - 1, person.id)}>
                  −
                </ActionIcon>
                <Text size="lg" fw={700} miw={28} ta="center" c={trips ? undefined : 'dimmed'}>
                  {trips}
                </Text>
                <ActionIcon variant="filled" color="red.9" size="lg" radius="xl" aria-label={`One more toilet trip for ${person.name}`} disabled={trips >= MAX_TOILET_TRIPS} onClick={() => setTrips(trips + 1, person.id)}>
                  +
                </ActionIcon>
              </Flex>
            );
          })
      ) : (
        <Text size="sm" c={participants.some((person) => tripsOf(person.id)) ? undefined : 'dimmed'}>
          {participants
            .map((person) => `${person.id === session?.person ? 'You' : person.name} ${tripsOf(person.id)}`)
            .join(' · ')}
        </Text>
      )}
      {session && (
        <Group gap="xs">
          <Button color="red.9" disabled={myTrips >= MAX_TOILET_TRIPS} onClick={() => setTrips(myTrips + 1)}>
            🚽 Toilet trip{forOthers ? ` (you: ${myTrips})` : ''}
          </Button>
          {myTrips > 0 && (
            <Button variant="default" onClick={() => setTrips(myTrips - 1)}>
              Undo
            </Button>
          )}
        </Group>
      )}

      <Text size="sm" fw={700} mt="xs">
        Notes
      </Text>
      {notes.length === 0 && !editingNote && (
        <Text size="xs" c="dimmed">
          No notes yet.
        </Text>
      )}
      {notes
        .filter((candidate) => !(editingNote && candidate.person === session?.person))
        .map((candidate) => (
          <Text key={candidate.person} size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            <Text span fw={700}>
              {candidate.person === session?.person ? 'You' : nameOf(candidate.person)}:
            </Text>{' '}
            {candidate.text}
          </Text>
        ))}
      {session && !editingNote && (
        <Button
          variant="light"
          color="red"
          size="compact-sm"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            setNote(myNote);
            setEditingNote(true);
          }}
        >
          {myNote ? 'Edit your note' : 'Add a note'}
        </Button>
      )}
      {editingNote && (
        <Stack gap="xs">
          <Textarea
            aria-label="Your note about this pub"
            value={note}
            onChange={(event) => setNote(event.currentTarget.value)}
            maxLength={MAX_NOTE_LENGTH}
            autosize
            minRows={2}
            autoFocus
            description={`${note.length} / ${MAX_NOTE_LENGTH}`}
          />
          <Group gap="xs">
            <Button color="red.9" onClick={saveNote}>
              Save
            </Button>
            <Button variant="default" onClick={() => setEditingNote(false)}>
              Cancel
            </Button>
          </Group>
        </Stack>
      )}

      <SecretRatings pubId={pubId} session={session} participants={participants} />

      {error && (
        <Alert color="red" withCloseButton onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
    </Stack>
  );
}
