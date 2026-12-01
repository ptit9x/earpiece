import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionDelta, isCaptionControlText } from '../dist/lib/llm/caption-parse.js';
import { ConversationBuffer } from '../dist/lib/llm/conversation-buffer.js';

test('rolling captions emit only words beyond the overlapping window', () => {
  assert.deepEqual(captionDelta('we need to download the map', 'download the map of Hanoi'), {
    delta: 'of Hanoi',
    revised: false,
  });
  assert.equal(captionDelta('we need the map', 'the map').delta, '');
  assert.equal(captionDelta('we need the map', 'another speaker starts').delta, 'another speaker starts');
});

test('Meet scroll control text is excluded without filtering spoken instructions', () => {
  assert.equal(isCaptionControlText('arrow_downwardChuyển xuống dưới cùng.'), true);
  assert.equal(isCaptionControlText('arrow_downwardChuyển xuống dưới cùng.&#x20;'), true);
  assert.equal(isCaptionControlText('Chuyển xuống dưới cùng.'), false);
});

test('caption updates stay in one turn through DOM delays, but split after a pause or speaker change', () => {
  const buffer = new ConversationBuffer();
  const now = Date.now();
  const append = (text, ts, speaker = 'Alice') =>
    buffer.append({ text, ts, speaker, mergePolicy: 'continuous', mergeWindowMs: 3500 });
  const first = append('We have a pipeline.', now);
  assert.equal(append('We need to download', now + 2000).id, first.id);
  assert.equal(append('the map of Hanoi.', now + 4000).id, first.id);
  assert.notEqual(append('Next topic.', now + 9000).id, first.id);
  assert.equal(append('Yes.', now + 9100, 'Bob').speaker, 'Bob');
  assert.equal(buffer.turns.length, 3);
});

import { CaptionTracker } from '../dist/lib/llm/caption-tracker.js';

test('per-block snapshots preserve single-word increments, revisions and rolling windows', () => {
  const tracker = new CaptionTracker();
  const buffer = new ConversationBuffer();
  const now = Date.now();
  const update = (id, text, offset = 0, speaker = 'Alice') =>
    buffer.upsertCaption({
      blockId: id,
      speaker,
      ts: now + offset,
      text: tracker.update(id, text, now + offset),
    });
  for (const text of ['We', 'We need', 'We need the', 'We need the old map']) update('a', text);
  assert.equal(buffer.turns.length, 1);
  assert.equal(buffer.lastTurn().text, 'We need the old map');
  const id = buffer.lastTurn().id;
  update('a', 'We need the new map', 1000);
  assert.equal(buffer.lastTurn().text, 'We need the new map');
  assert.equal(buffer.lastTurn().id, id);
  assert.equal(buffer.lastTurn().ts, now + 1000);
  update('a', 'the new map of Hanoi', 2000);
  assert.equal(buffer.lastTurn().text, 'We need the new map of Hanoi');
  update('b', 'Next sentence.', 2100);
  update('a', 'the new map of Saigon', 2200);
  assert.equal(buffer.lastTurn().text, 'We need the new map of Saigon Next sentence.');
  update('c', 'Agreed.', 2300, 'Bob');
  update('b', 'Next topic.', 2400);
  assert.equal(buffer.turns[0].text, 'We need the new map of Saigon Next topic.');
  assert.equal(buffer.turns[1].text, 'Agreed.');
  assert.equal(update('b', 'Next topic.', 2500), null);
});

test('separate DOM blocks with identical speech are kept, while corrections can replace all words', () => {
  const tracker = new CaptionTracker();
  assert.equal(tracker.update('a', 'First attempt', 1), 'First attempt');
  assert.equal(tracker.update('a', 'Completely corrected', 2), 'Completely corrected');
  const buffer = new ConversationBuffer();
  const now = Date.now();
  buffer.upsertCaption({ blockId: 'a', speaker: 'Alice', text: 'Yes', ts: now });
  buffer.upsertCaption({ blockId: 'b', speaker: 'Alice', text: 'Yes', ts: now + 100 });
  assert.equal(buffer.lastTurn().text, 'Yes Yes');
});
