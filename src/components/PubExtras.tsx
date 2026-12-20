import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Box, Button, Flex, Group, Image, Modal, SimpleGrid, Text, UnstyledButton } from '@mantine/core';
import { MAX_PHOTO_BYTES, type PhotoInfo } from '../lib/scoring';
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

/** Shrinks a photo from the phone's camera to something sensible to upload and store. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  let quality = 0.8;
  let longest = 1280;
  for (;;) {
    const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    // base64 is 4 characters for every 3 bytes.
    if (dataUrl.length * 0.75 < MAX_PHOTO_BYTES || longest <= 640) return dataUrl;
    longest -= 320;
    quality = 0.7;
  }
}

/** Photos taken on the crawl for one pub: a grid, a full-size viewer, and an "Add photo" button. */
export function PubPhotos({ pubId, crawl, participants }: { pubId: string; crawl: Crawl; participants: Participant[] }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<PhotoInfo | null>(null);
  const photos = crawl.state?.photos.filter((photo) => photo.pub === pubId) ?? [];
  const nameOf = (id: string) => participants.find((p) => p.id === id)?.name ?? id;

  useEffect(() => setError(null), [pubId]);

  const add = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      setError(await crawl.addPhoto(pubId, await shrink(file)));
    } catch {
      setError("Couldn't read that photo.");
    }
    setBusy(false);
    if (input.current) input.current.value = '';
  };

  if (!crawl.state) return null;

  return (
    <Box>
      <Flex justify="space-between" align="center" mb={6}>
        <Text size="sm" fw={700}>
          Photos from the crawl
        </Text>
        {crawl.session && (
          <>
            <Button variant="light" color="red" size="compact-sm" loading={busy} onClick={() => input.current?.click()}>
              Add photo
            </Button>
            <input ref={input} type="file" accept="image/*" hidden onChange={(event) => add(event.currentTarget.files?.[0])} />
          </>
        )}
      </Flex>
      {photos.length === 0 ? (
        <Text size="xs" c="dimmed">
          No photos yet.
        </Text>
      ) : (
        <SimpleGrid cols={3} spacing={6}>
          {photos.map((photo) => (
            <UnstyledButton key={photo.id} onClick={() => setViewing(photo)} aria-label={`Photo by ${nameOf(photo.person)}`}>
              <Image src={`/api/photo/${photo.id}`} alt="" radius="sm" fit="cover" style={{ aspectRatio: '1' }} loading="lazy" />
            </UnstyledButton>
          ))}
        </SimpleGrid>
      )}
      {error && (
        <Alert color="red" mt="xs" withCloseButton onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      <Modal
        opened={!!viewing}
        onClose={() => setViewing(null)}
        title={viewing && <Text fw={700}>{`${nameOf(viewing.person)} · ${clockOf(viewing.at)}`}</Text>}
        centered
        size="lg"
      >
        {viewing && (
          <>
            <Image src={`/api/photo/${viewing.id}`} alt="" radius="md" fit="contain" mah="70dvh" />
            {viewing.person === crawl.session?.person && (
              <Group justify="flex-end" mt="sm">
                <Button
                  variant="outline"
                  color="red"
                  size="compact-sm"
                  onClick={async () => {
                    setError(await crawl.deletePhoto(viewing.id));
                    setViewing(null);
                  }}
                >
                  Delete photo
                </Button>
              </Group>
            )}
          </>
        )}
      </Modal>
    </Box>
  );
}
