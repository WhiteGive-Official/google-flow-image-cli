import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ASPECT_OPTION_MAP,
  DELETE_PROJECT_RE,
  DELETE_PROJECT_SKIP_RE,
  GEN_RESOLUTION_MAP,
  MODEL_ALIAS_MAP,
  RESOLUTION_OPTION_MAP,
  THINKING_OPTION_MAP,
} from '../lib/selectors.mjs';

test('ASPECT_OPTION_MAP matches all 14 live Flow ratios 1-to-1 without cross-matching', () => {
  const liveOptions = [
    ['8:1', '8:1 宽横幅'],
    ['4:1', '4:1 全景'],
    ['21:9', '21:9 电影宽屏'],
    ['16:9', '16:9 宽屏'],
    ['3:2', '3:2 照片'],
    ['4:3', '4:3 电视'],
    ['5:4', '5:4 印刷'],
    ['1:8', '1:8 摩天大楼'],
    ['1:4', '1:4 高横幅'],
    ['9:16', '9:16 故事'],
    ['2:3', '2:3 海报'],
    ['3:4', '3:4 纵向'],
    ['4:5', '4:5 社交'],
    ['1:1', '1:1 头像'],
  ];

  for (const [ratio, label] of liveOptions) {
    const re = ASPECT_OPTION_MAP[ratio];
    assert.ok(re, `Missing ASPECT_OPTION_MAP entry for ${ratio}`);
    assert.equal(re.test(label), true, `Expected ${ratio} regex to match "${label}"`);

    for (const [otherRatio, otherLabel] of liveOptions) {
      if (otherRatio === ratio) continue;
      assert.equal(
        re.test(otherLabel),
        false,
        `Expected ${ratio} regex NOT to match "${otherLabel}" (${otherRatio})`,
      );
    }
  }
});

test('MODEL_ALIAS_MAP distinguishes Nano Banana 3, 2.1, 2 Lite, and Pro cleanly', () => {
  for (const alias of ['nano-banana-3', 'nb3', 'banana-3', 'banana3']) {
    assert.equal(MODEL_ALIAS_MAP[alias].test('🍌 Nano Banana 3'), true, `${alias} should match NB3`);
    assert.equal(MODEL_ALIAS_MAP[alias].test('🍌 Nano Banana 2.1'), false, `${alias} should not match NB2.1`);
    assert.equal(MODEL_ALIAS_MAP[alias].test('🍌 Nano Banana 2 Lite'), false, `${alias} should not match NB2 Lite`);
  }
  assert.equal(MODEL_ALIAS_MAP['nano-banana-2'].test('🍌 Nano Banana 2.1'), true);
  assert.equal(MODEL_ALIAS_MAP['nano-banana-2'].test('🍌 Nano Banana 2 Lite'), false);
  assert.equal(MODEL_ALIAS_MAP['nano-banana-2'].test('🍌 Nano Banana 3'), false);
  assert.equal(MODEL_ALIAS_MAP['nano-banana-2-lite'].test('🍌 Nano Banana 2 Lite'), true);
  assert.equal(MODEL_ALIAS_MAP['nano-banana-2-lite'].test('🍌 Nano Banana 2.1'), false);
  assert.equal(MODEL_ALIAS_MAP['nano-banana-pro'].test('🍌 Nano Banana Pro'), true);
  assert.equal(MODEL_ALIAS_MAP['nano-banana-pro'].test('🍌 Nano Banana 3'), false);
});

test('GEN_RESOLUTION_MAP, THINKING_OPTION_MAP, and RESOLUTION_OPTION_MAP prevent 1K/2K cross-matching', () => {
  assert.equal(GEN_RESOLUTION_MAP['1k'].test('1K'), true);
  assert.equal(GEN_RESOLUTION_MAP['1k'].test('2K'), false);
  assert.equal(GEN_RESOLUTION_MAP['2k'].test('2K'), true);
  assert.equal(GEN_RESOLUTION_MAP['2k'].test('1K'), false);

  assert.equal(THINKING_OPTION_MAP.low.test('低'), true);
  assert.equal(THINKING_OPTION_MAP.low.test('low'), true);
  assert.equal(THINKING_OPTION_MAP.medium.test('中'), true);
  assert.equal(THINKING_OPTION_MAP.medium.test('medium'), true);
  assert.equal(THINKING_OPTION_MAP.high.test('高'), true);
  assert.equal(THINKING_OPTION_MAP.high.test('high'), true);
  assert.equal(THINKING_OPTION_MAP.low.test('高'), false);

  assert.equal(RESOLUTION_OPTION_MAP['1k'].test('1K 原始尺寸'), true);
  assert.equal(RESOLUTION_OPTION_MAP['1k'].test('2K 原始尺寸'), false);
  assert.equal(RESOLUTION_OPTION_MAP['2k'].test('2K 原始尺寸'), true);
  assert.equal(RESOLUTION_OPTION_MAP['2k'].test('2K 已高清重塑'), true);
  assert.equal(RESOLUTION_OPTION_MAP.max.test('2K 原始尺寸'), true);
});

test('DELETE_PROJECT_RE matches project deletion items and ignores View Trash', () => {
  const skipSamples = ['delete 查看回收站', 'delete View trash', 'open trash'];
  for (const sample of skipSamples) {
    assert.equal(DELETE_PROJECT_SKIP_RE.test(sample), true, `Expected skip for "${sample}"`);
  }

  const deleteSamples = ['delete 删除', 'delete Delete', 'delete Delete project', '删除项目'];
  for (const sample of deleteSamples) {
    assert.equal(DELETE_PROJECT_SKIP_RE.test(sample), false, `Did not expect skip for "${sample}"`);
    assert.equal(DELETE_PROJECT_RE.test(sample), true, `Expected delete match for "${sample}"`);
  }
});
