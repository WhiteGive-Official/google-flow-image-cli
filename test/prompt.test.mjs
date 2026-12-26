import assert from 'node:assert/strict';
import test from 'node:test';
import { composePrompt } from '../lib/prompt.mjs';

test('composePrompt omits aspect when handled natively in Flow UI, includes when fallback enabled', () => {
  assert.equal(
    composePrompt({
      prompt: 'A cozy bookstore at dusk',
      aspect: '16:9',
      style: 'watercolor illustration',
      includeAspectInPrompt: false,
    }),
    'A cozy bookstore at dusk, style: watercolor illustration',
  );

  assert.equal(
    composePrompt({
      prompt: 'A cozy bookstore at dusk',
      aspect: '16:9',
      style: 'watercolor illustration',
      includeAspectInPrompt: true,
    }),
    'A cozy bookstore at dusk, aspect ratio 16:9, style: watercolor illustration',
  );

  assert.equal(
    composePrompt({
      prompt: '黄昏时分温馨的书店橱窗，招牌写着“晚风书屋”',
      aspect: '9:16',
      style: '水彩插画',
      includeAspectInPrompt: true,
    }),
    '黄昏时分温馨的书店橱窗，招牌写着“晚风书屋”，画幅比例 9:16，视觉风格：水彩插画',
  );
});

test('composePrompt avoids duplicating an aspect ratio already present in prompt', () => {
  assert.equal(
    composePrompt({
      prompt: 'Minimalist mountain poster in 16:9 widescreen',
      aspect: '16:9',
      style: 'flat vector',
      includeAspectInPrompt: true,
    }),
    'Minimalist mountain poster in 16:9 widescreen, style: flat vector',
  );

  assert.equal(
    composePrompt({
      prompt: 'Draw a tiny robot.',
      aspect: '1:1',
      includeAspectInPrompt: true,
    }),
    'Draw a tiny robot. aspect ratio 1:1',
  );
});

test('composePrompt rejects empty or whitespace-only prompts', () => {
  assert.throws(() => composePrompt({ prompt: '' }), /non-empty/);
  assert.throws(() => composePrompt({ prompt: '   \n\t  ' }), /non-empty/);
});
