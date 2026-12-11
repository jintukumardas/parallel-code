import { VOICE_MAX_SPEAK_CHARS } from '../../electron/shared/voice';
import { sentencesOf } from './narration';

/**
 * Turns an agent's Markdown reply into plain English worth hearing.
 *
 * Replies are written for the screen: code, tables, paths and link targets
 * read aloud are noise, and the voice would say stray marks like `|` or `#`
 * literally. So code and tables become a short note, paths shrink to the
 * file name, and the marks go.
 *
 * Replies arrive in two shapes. Chat replies keep their line breaks. Terminal
 * replies come from the agent's stop hook with every run of whitespace
 * squashed to one space and clipped with a trailing "…", so fences, list
 * markers and headings turn up mid-line and are found by pattern instead.
 */

const CODE_NOTE = "I've put some code on screen.";
const TABLE_NOTE = "There's a table on screen.";
const REST_NOTE = 'The rest is on screen.';

/** Placeholder lines for code and tables found before the line pass; private-use characters never appear in replies. */
const CODE_MARK = '\uE000code\uE000';
const TABLE_MARK = '\uE000table\uE000';
const MARK_CHARS = /[\uE000\uE001]/g;
/** Emoji, with the skin tones, joiners and selectors that glue them together. */
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200D|\uFE0F|\u20E3/gu;

const DEFAULT_MAX_CHARS = 700;
const COMMAND_MAX_CHARS = 80;
const QUESTION_MAX_CHARS = 200;
/** A flattened heading longer than this is more likely prose that happens to follow `#`. */
const MAX_HEADING_WORDS = 8;

const TERMINAL = /[.!?…]["'”’)\]]*$/;

export interface SpeakableOptions {
  /** Longest result, the "rest is on screen" note included. */
  maxChars?: number;
}

/** An agent's final reply as plain spoken English, capped at whole sentences. */
export function speakableReply(markdown: string, options: SpeakableOptions = {}): string {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  let text = markdown.replace(/\r\n?/g, '\n').replace(MARK_CHARS, '');
  const flat = !text.includes('\n');
  // The stop hook marks a clipped reply with a trailing ellipsis; a chat reply
  // keeps its line breaks, so only a single-line reply can have been clipped.
  let clipped = false;
  if (flat && text.trimEnd().endsWith('…')) {
    clipped = true;
    text = text.trimEnd().slice(0, -1);
  }
  text = replaceFences(text.replace(/<!--[\s\S]*?-->/g, ' '));
  if (flat) text = unflatten(replaceFlatTables(text));

  const parts: { text: string; heading: boolean }[] = [];
  let saidCode = false;
  let saidTable = false;
  for (const block of blocksOf(text)) {
    if (block.kind === 'code') {
      if (!saidCode) parts.push({ text: CODE_NOTE, heading: false });
      saidCode = true;
    } else if (block.kind === 'table') {
      if (!saidTable) parts.push({ text: TABLE_NOTE, heading: false });
      saidTable = true;
    } else {
      const spoken = speakInline(block.text);
      if (/[\p{L}\p{N}]/u.test(spoken))
        parts.push({ text: spoken, heading: block.kind === 'heading' });
    }
  }

  // A clipped reply ends mid-sentence; that fragment is dropped, not finished.
  const last = parts[parts.length - 1];
  if (clipped && last && !TERMINAL.test(last.text)) {
    const whole = sentencesOf(last.text).slice(0, -1).join(' ');
    if (whole) last.text = whole;
    else if (parts.length > 1) parts.pop();
    else last.text = `${last.text}…`;
  }

  const spoken = parts
    .map((part, i) => {
      if (TERMINAL.test(part.text)) return part.text;
      // A colon leading into a list or code reads well as it is.
      if (part.text.endsWith(':') && !part.heading && i < parts.length - 1) return part.text;
      return `${part.text.replace(/[\s:;,]+$/, '')}.`;
    })
    .join(' ');
  return capSpeech(spoken, maxChars, clipped);
}

/**
 * Splits spoken text into sentence-sized requests, so the next can be
 * synthesized while one plays. A sentence over the limit splits between words.
 */
export function speakableChunks(text: string, maxChars = VOICE_MAX_SPEAK_CHARS): string[] {
  const limit = Math.max(1, maxChars);
  const chunks: string[] = [];
  for (const sentence of sentencesOf(text.replace(/\s+/g, ' '))) {
    if (sentence.length <= limit) {
      chunks.push(sentence);
      continue;
    }
    let current = '';
    for (const word of sentence.split(' ')) {
      for (const piece of slicesOf(word, limit)) {
        const next = current ? `${current} ${piece}` : piece;
        if (next.length > limit && current) {
          chunks.push(current);
          current = piece;
        } else current = next;
      }
    }
    if (current) chunks.push(current);
  }
  return chunks;
}

export interface NeedsInput {
  prompt: 'permission' | 'question';
  toolName?: string;
  detail?: string;
  agentName?: string;
}

/** What the voice says when an agent is blocked waiting for the user. */
export function needsInputLine(input: NeedsInput): string {
  const who = nonEmpty(input.agentName?.trim()) ?? 'The agent';
  const detail = input.detail?.replace(/\s+/g, ' ').trim() ?? '';
  if (input.prompt === 'question') {
    const asked = clipWords(speakInline(detail), QUESTION_MAX_CHARS);
    if (!/[\p{L}\p{N}]/u.test(asked)) return `${who} has a question for you.`;
    return `${who} asks: ${TERMINAL.test(asked) ? asked : `${asked.replace(/[\s:;,]+$/, '')}.`}`;
  }
  const purpose = permissionPurpose(input.toolName?.trim() ?? '', detail);
  return `${who} needs your permission${purpose.replace(/[\s.,;:!?]+$/, '')}.`;
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

function permissionPurpose(tool: string, detail: string): string {
  if (!tool) return '';
  if (EDIT_TOOLS.has(tool)) {
    const file = detail.split(/[\\/]/).filter(Boolean).pop();
    return file ? ` to edit ${speakInline(file)}` : ' to edit a file';
  }
  if (tool === 'Bash') {
    const command = clipWords(finishSymbols(speakCode(detail)), COMMAND_MAX_CHARS);
    return command ? ` to run ${command}` : ' to run a command';
  }
  // MCP tools are named mcp__server__tool; said as words they make sense.
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
  const name = mcp ? `${mcp[1] ?? ''} ${mcp[2] ?? ''}` : tool;
  return ` to use ${name.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()}`;
}

/** Applies the length cap at sentence ends, noting on screen what was left out. */
function capSpeech(text: string, maxChars: number, clipped: boolean): string {
  if (!clipped && text.length <= maxChars) return text;
  if (!text) return REST_NOTE;
  const note = ` ${REST_NOTE}`;
  const budget = maxChars - note.length;
  let kept = '';
  for (const sentence of sentencesOf(text)) {
    const next = kept ? `${kept} ${sentence}` : sentence;
    if (next.length > budget) break;
    kept = next;
  }
  if (kept) return `${kept}${note}`;
  const cut = clipWords(sentencesOf(text)[0] ?? '', budget - 1);
  return cut ? `${cut}…${note}` : REST_NOTE;
}

/** The text up to `max` characters, cut between words. */
function clipWords(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 0) return '';
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : text.slice(0, max)).replace(/[\s,;:.\-–—]+$/, '');
}

function slicesOf(word: string, max: number): string[] {
  const slices: string[] = [];
  for (let at = 0; at < word.length; at += max) slices.push(word.slice(at, at + max));
  return slices;
}

function nonEmpty(text: string | undefined): string | undefined {
  return text ? text : undefined;
}

// ---------------------------------------------------------------------------
// Blocks

/**
 * Replaces fenced code with a placeholder line. Fences are matched anywhere,
 * not just at line starts, because flattened replies carry them mid-line; an
 * unclosed fence (cut off by the clip) swallows the rest of the reply.
 */
function replaceFences(text: string): string {
  const open = /`{3,}|~{3,}/g;
  let out = '';
  let from = 0;
  for (;;) {
    open.lastIndex = from;
    const start = open.exec(text);
    if (!start) break;
    const fence = start[0];
    const close = new RegExp(`${fence.startsWith('`') ? '`' : '~'}{${fence.length},}`, 'g');
    close.lastIndex = start.index + fence.length;
    const end = close.exec(text);
    out += `${text.slice(from, start.index)}\n\n${CODE_MARK}\n\n`;
    if (!end) return out;
    from = end.index + end[0].length;
  }
  return out + text.slice(from);
}

/**
 * Replaces a flattened pipe table with a placeholder. The delimiter row
 * (`|---|---|`) gives it away; the header runs back to the last sentence end,
 * the body on while pipes keep coming close together.
 */
function replaceFlatTables(text: string): string {
  const delimiter = /\|(?:\s*:?-{3,}:?\s*\|)+/g;
  let out = '';
  let from = 0;
  for (const row of text.matchAll(delimiter)) {
    const at = row.index ?? 0;
    if (at < from) continue;
    const before = text.slice(from, at);
    const boundary = Math.max(before.search(/[.!?:]\s[^.!?:]*$/), 0);
    const headerPipe = before.indexOf('|', boundary);
    const start = from + (headerPipe === -1 ? before.length : headerPipe);
    let end = at + row[0].length;
    for (;;) {
      const pipe = text.indexOf('|', end);
      if (pipe === -1 || pipe - end > 80) break;
      end = pipe + 1;
    }
    out += `${text.slice(from, start)}\n\n${TABLE_MARK}\n\n`;
    from = end;
  }
  return out + text.slice(from);
}

/** Puts a flattened reply's headings and list items back on lines of their own. */
function unflatten(text: string): string {
  return text
    .split(/\n+/)
    .map((piece) => (piece === CODE_MARK || piece === TABLE_MARK ? piece : unflattenPiece(piece)))
    .join('\n\n');
}

function unflattenPiece(piece: string): string {
  const lines: string[] = [];
  for (const part of piece.split(/\s+(?=#{1,6}\s+\S)/)) {
    const heading = /^\s*(#{1,6})\s+(.*)$/.exec(part);
    if (!heading) {
      lines.push(...listLines(part));
      continue;
    }
    const [title, rest] = splitFlatHeading(heading[2] ?? '');
    if (title) lines.push(`${heading[1] ?? '#'} ${title}`);
    if (rest) lines.push(...listLines(rest));
  }
  return lines.join('\n');
}

const LIST_MARKER = /^(?:[-*+]|\d{1,2}[.)])$/;
/** Small words that sit inside a title without starting the prose after it. */
const CONNECTORS = new Set('a an and at by for in of on or the to vs with'.split(' '));

/**
 * Where a flattened heading ends and its section's first sentence begins.
 * Headings are a few capitalized words; prose is a capitalized word followed
 * by lowercase ones. So "Testing All tests pass" splits before "All", and
 * "Next steps You should" before "You".
 */
function splitFlatHeading(text: string): [string, string] {
  const words = text.split(/\s+/).filter(Boolean);
  let scope = words.findIndex((word) => LIST_MARKER.test(word));
  if (scope === -1) scope = words.length;
  // A heading never runs past the end of a sentence.
  const stop = words.slice(0, scope).findIndex((word) => /[.!?:]$/.test(word));
  if (stop !== -1) scope = stop + 1;
  const isLower = (word: string) => /^[a-z]/.test(word) && !CONNECTORS.has(word.toLowerCase());
  const isCap = (word: string) => /^[A-Z]/.test(word);

  let end = scope;
  const lower = words.slice(0, scope).findIndex(isLower);
  if (lower >= 2 && isCap(words[lower - 1] ?? '')) end = lower - 1;
  else if (lower !== -1) {
    const next = words.slice(lower + 1, scope).findIndex(isCap);
    if (next !== -1) end = lower + 1 + next;
  } else if (stop !== -1 && /[.!?]$/.test(words[stop] ?? '')) end = 1;
  end = Math.max(end, 1);

  if (end > MAX_HEADING_WORDS) return ['', text];
  return [words.slice(0, end).join(' '), words.slice(end).join(' ')];
}

/**
 * Splits inline list items onto lines. A list only starts after a colon or a
 * sentence end, so hyphenated prose and minus signs stay as they are; once
 * one has started, every later marker begins another item.
 */
function listLines(text: string): string[] {
  const lines: string[] = [];
  let inList = /^\s*(?:[-*+]|\d{1,2}[.)])\s/.test(text);
  let start = 0;
  for (const marker of text.matchAll(/\s(?:[-*+]|\d{1,2}[.)])\s+(?=\S)/g)) {
    const at = marker.index ?? 0;
    if (!inList) {
      if (!/[:.!?]$/.test(text.slice(0, at))) continue;
      inList = true;
    }
    lines.push(text.slice(start, at).trim());
    start = at + 1;
  }
  lines.push(text.slice(start).trim());
  return lines.filter(Boolean);
}

type Block = { kind: 'text' | 'heading'; text: string } | { kind: 'code' } | { kind: 'table' };

const INDENTED = /^(?: {4}|\t)/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$|^\s*\|\s*:?-+:?\s*\|\s*$/;

/** Reads a reply line by line into paragraphs, headings, list items, code and tables. */
function blocksOf(markdown: string): Block[] {
  const lines = markdown.split('\n');
  const blocks: Block[] = [];
  let open: string[] | undefined;
  let inList = false;
  let prevBlank = true;
  const flush = () => {
    if (open) blocks.push({ kind: 'text', text: open.join(' ') });
    open = undefined;
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    // Indented code needs a blank line before it, and inside a list the
    // indent means a continued item instead.
    if (prevBlank && !inList && INDENTED.test(raw) && raw.trim()) {
      flush();
      blocks.push({ kind: 'code' });
      let last = i;
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j] ?? '';
        if (!next.trim()) continue;
        if (!INDENTED.test(next)) break;
        last = j;
      }
      i = last;
      continue;
    }

    const line = raw.replace(/^\s{0,3}(?:>\s?)+/, '');
    const trimmed = line.trim();
    if (!trimmed) {
      flush();
      prevBlank = true;
      continue;
    }
    prevBlank = false;

    if (trimmed === CODE_MARK || trimmed === TABLE_MARK) {
      flush();
      blocks.push({ kind: trimmed === CODE_MARK ? 'code' : 'table' });
      prevBlank = true;
      continue;
    }
    if (line.includes('|') && TABLE_DELIMITER.test(lines[i + 1] ?? '')) {
      flush();
      blocks.push({ kind: 'table' });
      i++;
      while ((lines[i + 1] ?? '').includes('|')) i++;
      continue;
    }
    // Thematic breaks, and setext underlines that end the paragraph above.
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line) || /^\s{0,3}=+\s*$/.test(line)) {
      flush();
      continue;
    }
    const heading = /^\s{0,3}#{1,6}(?:\s+(.*))?$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: 'heading', text: (heading[1] ?? '').replace(/\s+#+\s*$/, '') });
      inList = false;
      continue;
    }
    if (/^\s{0,3}\[[^\]]+\]:\s+\S/.test(line)) {
      flush();
      continue;
    }
    const item = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      open = [(item[1] ?? '').replace(/^\[[ xX]\]\s+/, '')];
      inList = true;
      continue;
    }
    if (open) open.push(trimmed);
    else {
      open = [trimmed];
      if (!/^\s/.test(raw)) inList = false;
    }
  }
  flush();
  return blocks;
}

// ---------------------------------------------------------------------------
// Inline text

const URL = /\b(?:https?:\/\/|www\.)[^\s<>]*[^\s<>.,;:!?)\]'"]/gi;

/** One block's text with inline Markdown, links, paths and symbols made speakable. */
function speakInline(text: string): string {
  // Code spans first, so link and emphasis syntax inside them is left alone.
  const spans: string[] = [];
  let s = text.replace(/(`+)(.+?)\1(?!`)/g, (_match: string, _ticks: string, code: string) => {
    spans.push(speakCode(code.trim()));
    return `\uE001${spans.length - 1}\uE001`;
  });
  s = s
    .replace(/\\([\\`*_{}[\]()#+\-.!|~<>])/g, '$1')
    .replace(/!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])/g, '')
    .replace(/\[([^\]]+)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1')
    .replace(/<(?:https?|mailto):[^>\s]+>/gi, ' a link ')
    .replace(/<\/?[A-Za-z][\w-]*(?:\s[^<>]*)?\/?>/g, ' ')
    .replace(URL, 'a link')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&(?:#39|apos);/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])/g, '$1')
    .replace(/(?<![\w_])_(?=\S)(.+?)(?<=\S)_(?![\w_])/g, '$1');
  s = speakPaths(s, true).replace(
    /\uE001(\d+)\uE001/g,
    (_match: string, n: string) => spans[Number(n)] ?? '',
  );
  return finishSymbols(s);
}

/** Code is kept as written, except links and long paths, which say nothing useful aloud. */
function speakCode(code: string): string {
  return speakPaths(code.replace(URL, 'a link'), false);
}

const PATH =
  /(?<![\w@.~/-])((?:~|\.{1,2})?\/?(?:(?:\.\.|[\w@+-][\w@.+-]*)\/)+[\w@.+-]*)(?::(\d+)(?:[-–](\d+))?(?::\d+)?|#L(\d+)(?:-L?(\d+))?)?/g;
const FILE_LINE =
  /(?<![\w./-])([\w-]+(?:\.[\w-]+)*\.[A-Za-z]\w{0,7}):(\d+)(?:[-–](\d+))?(?::\d+)?(?!\w)/g;

/**
 * Shortens file paths to their file name, with any line number said as words.
 * In prose a slash is often just "and/or", so there a path needs a file
 * extension, a leading `/`, `./` or `~/`, a trailing `/` or three segments;
 * inside code any slashed word counts.
 */
function speakPaths(text: string, strict: boolean): string {
  return text
    .replace(
      PATH,
      (
        match: string,
        path: string,
        line?: string,
        toLine?: string,
        hashLine?: string,
        hashTo?: string,
      ) => {
        let file = path;
        let tail = '';
        const start = line ?? hashLine;
        if (!start) {
          const dots = /\.+$/.exec(file);
          if (dots) {
            tail = dots[0];
            file = file.slice(0, -tail.length);
          }
        }
        const segments = file
          .split('/')
          .filter((segment) => segment && segment !== '.' && segment !== '..');
        const name = segments[segments.length - 1];
        if (!name || !/[A-Za-z]/.test(file)) return match;
        const anchored = /^(?:~|\.{0,2})\//.test(file) || file.endsWith('/');
        const pathLike = strict
          ? anchored || /\.[A-Za-z]\w{0,7}$/.test(name) || segments.length >= 3
          : anchored || segments.length >= 2;
        if (!pathLike) return match;
        return `${name}${spokenLines(start, toLine ?? hashTo)}${tail}`;
      },
    )
    .replace(FILE_LINE, (_match: string, file: string, line: string, toLine?: string) => {
      return `${file}${spokenLines(line, toLine)}`;
    });
}

function spokenLines(start: string | undefined, end: string | undefined): string {
  if (!start) return '';
  return end ? ` lines ${start} to ${end}` : ` line ${start}`;
}

/** Last pass: arrows and ampersands as words, and no marks the voice would read out. */
function finishSymbols(text: string): string {
  return text
    .replace(/\s*(?:->|=>|→|⟶|⇒|⟹)\s*/g, ' to ')
    .replace(/\s*&&\s*/g, ' and ')
    .replace(/\s*\|\|\s*/g, ' or ')
    .replace(/\s*&\s*/g, ' and ')
    .replace(EMOJI, '')
    .replace(/[|#*_~`[\]\\^]/g, ' ')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/([.!?])[.]+(?=\s|$)/g, '$1')
    .trim();
}
