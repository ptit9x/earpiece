import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitTranscriptParagraphs, transcriptTranslationKey } from '../dist/lib/llm/transcript-paragraphs.js';

test('groups three sentences and keeps the remaining sentence', () => {
  assert.deepEqual(splitTranscriptParagraphs('First. Second? Third! Fourth.'), ['First. Second? Third!', 'Fourth.']);
});

test('preserves decimals, URLs, quotes, Vietnamese and unfinished captions', () => {
  const text = 'Giá là 3.14 tại example.com nhé. “Đúng rồi!” Còn phần tiếp theo';
  assert.equal(splitTranscriptParagraphs(text).join(' '), text);
  assert.deepEqual(splitTranscriptParagraphs(''), []);
});

test('bounds unpunctuated recognition without losing any words', () => {
  const text = Array.from({ length: 185 }, (_, i) => `word${i}`).join(' ');
  const paragraphs = splitTranscriptParagraphs(text);
  assert.equal(paragraphs.join(' '), text);
  assert.ok(paragraphs.every(part => part.split(' ').length <= 60));
});

test('paragraph translations have distinct keys from each other and whole turns', () => {
  assert.equal(transcriptTranslationKey(12), '12');
  assert.equal(transcriptTranslationKey(12, 0), '12:0');
  assert.notEqual(transcriptTranslationKey(12, 0), transcriptTranslationKey(12, 1));
});
