function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasCjk(text) {
  return /[\u4e00-\u9fff]/.test(text);
}

/**
 * Compose the final prompt sent to Google Flow.
 * Only injects aspect ratio into text when native UI selection was unavailable (includeAspectInPrompt=true).
 * @param {object} options
 * @param {string} options.prompt
 * @param {string} [options.aspect]
 * @param {string} [options.style]
 * @param {boolean} [options.includeAspectInPrompt]
 * @returns {string}
 */
export function composePrompt({ prompt, aspect, style, includeAspectInPrompt = false }) {
  const base = String(prompt ?? '').trim();
  if (!base) {
    throw new Error('Prompt must be a non-empty string.');
  }

  const cjk = hasCjk(base);
  const extras = [];

  const cleanAspect = String(aspect ?? '').trim();
  if (includeAspectInPrompt && cleanAspect) {
    const ratioRe = new RegExp(`(?<![\\d:])${escapeRegExp(cleanAspect)}(?![\\d:])`, 'i');
    if (!ratioRe.test(base)) {
      extras.push(cjk ? `画幅比例 ${cleanAspect}` : `aspect ratio ${cleanAspect}`);
    }
  }

  const cleanStyle = String(style ?? '').trim();
  if (cleanStyle) {
    extras.push(cjk ? `视觉风格：${cleanStyle}` : `style: ${cleanStyle}`);
  }

  if (extras.length === 0) {
    return base;
  }

  const separator = cjk ? '，' : ', ';
  if (/[。！？.!?]$/.test(base)) {
    return `${base} ${extras.join(separator)}`;
  }
  return `${base}${separator}${extras.join(separator)}`;
}
