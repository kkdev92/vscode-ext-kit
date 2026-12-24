// The messages that the source of an extension asks to be translated.
//
// They are read with a small reader of its own rather than with a compiler: the
// package has no dependencies, and an extension need not have one that can be
// called from here. It knows as much of the language as it takes to tell a text
// from a comment, a regular expression and a template, and nothing of what the
// code means. So a message counts when it is written in the call, and a call
// that takes its message from elsewhere is reported as one.

// Each of these is tried at one position, and only there.
const SPACE = /(?:\s|\/\/.*|\/\*[^]*?\*\/)*/y;
const WORD = /#?[\p{ID_Start}$_][\p{ID_Continue}$]*/uy;
const NUMBER = /\.?\d[\w.]*/y;
const TEXT = /'(?:\\(?:\r\n|[^])|[^'\\\r\n])*'|"(?:\\(?:\r\n|[^])|[^"\\\r\n])*"/y;
const TEMPLATE = /(?:\\[^]|\$(?!\{)|[^`\\$])*/y;
const REGEX = /\/(?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^[/\\\r\n])+\/[a-z]*/y;

/** The words that a value follows, so that a slash after one begins a regular expression. */
const BEFORE_VALUE = new Set(
  'return typeof instanceof in of new delete void throw case do else await yield'.split(' ')
);

const ESCAPED = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };

/** The text that a literal stands for, from what is between its quotes. */
function textOf(raw) {
  return raw.replace(
    /\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|(\r\n|[^]))/gi,
    (_all, point, unit, byte, other) => {
      const code = point ?? unit ?? byte;
      if (code !== undefined) {
        return String.fromCodePoint(Number.parseInt(code, 16));
      }
      // A line that ends in a backslash goes on in the next one.
      return /^[\r\n\u2028\u2029]/.test(other) ? '' : (ESCAPED[other] ?? other);
    }
  );
}

/** Whether a slash after `token` begins a regular expression. After a value it divides. */
function beginsRegex(token, source) {
  if (token === undefined || token.kind !== 'mark') {
    return token === undefined || (token.kind === 'word' && BEFORE_VALUE.has(token.value));
  }
  // `</` closes a tag, and what `++` or `--` follows is a value.
  const pair = source.slice(token.at - 1, token.at + 1);
  return !')]}<'.includes(token.value) && pair !== '++' && pair !== '--';
}

/**
 * Splits source into words, marks, texts and the rest. A template with a
 * substitution is a token without a value, with the code of the substitution in
 * braces after it.
 */
function tokensOf(source) {
  const tokens = [];
  // One for each brace that is open: whether it holds the code of a template.
  const braces = [];
  // Where a text begins that does not end on its line, which no source has.
  const broken = [];
  let at = /^#!.*/.exec(source)?.[0].length ?? 0;

  const take = (pattern) => {
    pattern.lastIndex = at;
    const found = pattern.exec(source)?.[0];
    at += found?.length ?? 0;
    return found;
  };
  const add = (kind, start, value) => {
    tokens.push({ kind, at: start, value });
  };
  const template = (start, isFirst) => {
    const raw = take(TEMPLATE);
    const ends = source[at] === '`';
    if (isFirst) {
      // The line ends of a template are \n, whatever the file has.
      add('text', start, ends ? textOf(raw.replace(/\r\n?/g, '\n')) : undefined);
    }
    if (ends) {
      at += 1;
    } else if (at < source.length) {
      add('mark', at + 1, '{');
      braces.push(true);
      at += 2;
    } else {
      broken.push(start);
    }
  };

  for (take(SPACE); at < source.length; take(SPACE)) {
    const start = at;
    const mark = source[at];
    let value;
    if (mark === '`') {
      at += 1;
      template(start, true);
    } else if ((value = take(TEXT)) !== undefined) {
      add('text', start, textOf(value.slice(1, -1)));
    } else if ((value = take(WORD)) !== undefined) {
      add('word', start, value);
    } else if (
      take(NUMBER) !== undefined ||
      (mark === '/' && beginsRegex(tokens.at(-1), source) && take(REGEX) !== undefined)
    ) {
      add('value', start);
    } else {
      at += 1;
      add('mark', start, mark);
      if (mark === '{') {
        braces.push(false);
      } else if (mark === '}' && braces.pop() === true) {
        template(start, false);
      } else if (mark === "'" || mark === '"') {
        broken.push(start);
      }
    }
  }
  return { tokens, broken };
}

const isMark = (token, value) => token?.kind === 'mark' && token.value === value;

/** What is between the bracket at `open` and the one that closes it, split at its commas. */
function partsAfter(tokens, open) {
  const parts = [[]];
  let depth = 0;
  for (let index = open + 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.kind === 'mark') {
      if ('([{'.includes(token.value)) {
        depth += 1;
      } else if (')]}'.includes(token.value)) {
        if (depth === 0) {
          break;
        }
        depth -= 1;
      } else if (token.value === ',' && depth === 0) {
        parts.push([]);
        continue;
      }
    }
    parts.at(-1).push(token);
  }
  // Nothing between the brackets, or a comma after the last part.
  return parts.at(-1).length === 0 ? parts.slice(0, -1) : parts;
}

/** The text of `'…'`, or of several with a `+` between them. */
function literalOf(tokens) {
  const isLiteral =
    tokens.length % 2 === 1 &&
    tokens.every((token, index) =>
      index % 2 === 0 ? token.kind === 'text' && token.value !== undefined : isMark(token, '+')
    );
  return isLiteral
    ? tokens
        .filter((_token, index) => index % 2 === 0)
        .map((token) => token.value)
        .join('')
    : undefined;
}

/** How many values there are, or `undefined` when their number or their names are not known. */
function countOf(parts) {
  const isKnown = !parts.some((part) => isMark(part[0], '.'));
  return isKnown && !(parts.length === 1 && isMark(parts[0][0], '{')) ? parts.length : undefined;
}

/** A message given with its comment and its values, as `{ message, comment, args }`. */
function describedMessage(tokens) {
  const properties = new Map(
    // `{ args }` has its value elsewhere.
    partsAfter(tokens, 0).map((part) => [part[0]?.value, isMark(part[1], ':') ? part.slice(2) : []])
  );
  const list = (name) => {
    const value = properties.get(name) ?? [];
    return isMark(value[0], '[') ? partsAfter(value, 0) : undefined;
  };
  const message = literalOf(properties.get('message') ?? []);
  const comments = properties.has('comment')
    ? (list('comment') ?? [properties.get('comment')]).map(literalOf)
    : [];
  if (message === undefined || comments.includes(undefined)) {
    return undefined;
  }
  const values = properties.has('args') ? list('args') : [];
  return { message, comments, given: values === undefined ? undefined : countOf(values) };
}

/** Whether the word at `index` is the `t` of `l10n.t`, however `l10n` was reached. */
function isTranslate(tokens, index) {
  let before = index - 1;
  if (tokens[index].value !== 't' || !isMark(tokens[before], '.')) {
    return false;
  }
  do {
    before -= 1;
  } while (isMark(tokens[before], '?') || isMark(tokens[before], '!'));
  return tokens[before]?.kind === 'word' && /l10n$|^#?localization$/i.test(tokens[before].value);
}

/**
 * The messages in the source of one file.
 *
 * `markers` are the names of functions that take a message for a translation
 * that happens elsewhere, such as one for the texts of a table.
 *
 * Returns the `messages`, each with its text, its comments for translators, how
 * many values the call gives and its line; the lines of the calls whose message
 * comes from `elsewhere`; and the lines where a text is `broken` off, after
 * which nothing that was read can be relied on.
 */
export function messagesIn(source, markers = new Set()) {
  const messages = [];
  const elsewhere = [];
  // Without one of the names there is no call, whatever else is in the file.
  const lower = source.toLowerCase();
  const names = ['l10n', 'localization', ...markers];
  if (!names.some((name) => lower.includes(name.toLowerCase()))) {
    return { messages, elsewhere, broken: [] };
  }

  const { tokens, broken } = tokensOf(source);
  const lineEnds = Array.from(source.matchAll(/\n/g), ({ index }) => index);
  const lineOf = (at) => lineEnds.findLastIndex((end) => end < at) + 2;

  for (const [index, token] of tokens.entries()) {
    if (token.kind !== 'word' || !isMark(tokens[index + 1], '(')) {
      continue;
    }
    const isTranslation = isTranslate(tokens, index);
    const isMarker = markers.has(token.value) && tokens[index - 1]?.value !== 'function';
    if (!isTranslation && !isMarker) {
      continue;
    }
    const [first = [], ...values] = partsAfter(tokens, index + 1);
    const text = literalOf(first);
    const found =
      text !== undefined
        ? { message: text, comments: [], given: isTranslation ? countOf(values) : undefined }
        : isMark(first[0], '{')
          ? describedMessage(first)
          : undefined;
    if (found === undefined) {
      elsewhere.push(lineOf(token.at));
    } else {
      messages.push({ ...found, line: lineOf(token.at) });
    }
  }
  return { messages, elsewhere, broken: broken.map(lineOf) };
}

/** The key a message has in a bundle, which is what VS Code looks for. */
export function keyOf({ message, comments }) {
  return comments.length === 0 ? message : `${message}/${comments.join('')}`;
}
