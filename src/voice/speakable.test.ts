import { describe, expect, it } from 'vitest';
import { needsInputLine, speakableChunks, speakableReply } from './speakable';

const CODE = "I've put some code on screen.";
const TABLE = "There's a table on screen.";
const REST = 'The rest is on screen.';

describe('speakableReply', () => {
  it.each([
    ['empty input', '', ''],
    ['whitespace only', '  \n\t\n ', ''],
    ['only code', '```ts\nconst a = 1;\n```', CODE],
    ['plain prose', 'All tests pass.', 'All tests pass.'],
    ['a sentence without an end mark', 'All tests pass', 'All tests pass.'],
  ])('%s', (_name, input, expected) => {
    expect(speakableReply(input)).toBe(expected);
  });

  describe('code blocks', () => {
    it.each([
      [
        'backtick fence',
        'Here is the fix:\n\n```ts\nconst a = 1;\n```\n\nDone.',
        `Here is the fix: ${CODE} Done.`,
      ],
      ['tilde fence', 'Fix:\n~~~\nx\n~~~\nDone.', `Fix: ${CODE} Done.`],
      [
        'only the first block gets the note',
        'One:\n```\na\n```\nTwo:\n```\nb\n```\nThree.',
        `One: ${CODE} Two: Three.`,
      ],
      [
        'a longer fence holds a shorter one',
        '````md\n```\ninner\n```\n````\nAfter.',
        `${CODE} After.`,
      ],
      [
        'an unclosed fence swallows the rest',
        'Look:\n```\nconst a = 1;\nAnd more',
        `Look: ${CODE}`,
      ],
      [
        'indented code after a blank line',
        'Text\n\n    indented code\n    more\n\nAfter.',
        `Text. ${CODE} After.`,
      ],
      [
        'indented lines inside a list are not code',
        '- Item\n\n    more about it\n\nEnd.',
        'Item. more about it. End.',
      ],
      [
        'a colon before code at the very end becomes a full stop',
        'Here it is:\n```\nx\n```',
        `Here it is: ${CODE}`,
      ],
    ])('%s', (_name, input, expected) => {
      expect(speakableReply(input)).toBe(expected);
    });
  });

  describe('tables', () => {
    it.each([
      [
        'a pipe table becomes one note',
        'Results:\n\n| Test | Status |\n|---|:---:|\n| unit | pass |\n| lint | pass |\n\nAll good.',
        `Results: ${TABLE} All good.`,
      ],
      [
        'a second table is not announced again',
        '| a | b |\n| - | - |\n| 1 | 2 |\n\nAnd:\n\n| c |\n| --- |\n| 3 |',
        `${TABLE} And.`,
      ],
      ['a lone pipe in prose is not a table', 'Use a | b here.', 'Use a b here.'],
    ])('%s', (_name, input, expected) => {
      expect(speakableReply(input)).toBe(expected);
    });
  });

  describe('inline code and paths', () => {
    it.each([
      ['inline code keeps its content', 'Run `npm test` now.', 'Run npm test now.'],
      [
        'a long path in code says its file name',
        'I changed `src/store/ui.ts`.',
        'I changed ui.ts.',
      ],
      [
        'a path inside a command',
        'Run `npm run test:unit -- src/voice/a.test.ts`.',
        'Run npm run test:unit -- a.test.ts.',
      ],
      ['file and line in code', 'See `src/store/ui.ts:42`.', 'See ui.ts line 42.'],
      ['file, line and column', 'See `ui.ts:42:7`.', 'See ui.ts line 42.'],
      ['a line range', 'See src/store/ui.ts:10-20 for it.', 'See ui.ts lines 10 to 20 for it.'],
      ['a GitHub line anchor', 'See src/store/ui.ts#L12 there.', 'See ui.ts line 12 there.'],
      [
        'a bare path in prose',
        'I edited src/store/ui.ts and src/voice/x.ts.',
        'I edited ui.ts and x.ts.',
      ],
      ['a bare file and line', 'It breaks at ui.ts:42.', 'It breaks at ui.ts line 42.'],
      ['an absolute path', 'Logs are in /var/log/app.', 'Logs are in app.'],
      ['a relative path', 'Open ./scripts/build.', 'Open build.'],
      ['a directory with a trailing slash', 'Look in src/voice/ first.', 'Look in voice first.'],
      ['and/or stays prose', 'Read and/or write.', 'Read and/or write.'],
      [
        'dates and fractions stay',
        'On 12/11/2026 about 1/2 passed.',
        'On 12/11/2026 about 1/2 passed.',
      ],
      ['snake case in code is said as words', 'Set `user_id` please.', 'Set user id please.'],
      ['markup inside code is left alone', 'Type `[a](b)` there.', 'Type a (b) there.'],
    ])('%s', (_name, input, expected) => {
      expect(speakableReply(input)).toBe(expected);
    });
  });

  describe('links and HTML', () => {
    it.each([
      ['a link says its text', 'Read [the docs](https://example.com/docs).', 'Read the docs.'],
      [
        'a reference link says its text',
        'Read [the docs][1].\n\n[1]: https://example.com',
        'Read the docs.',
      ],
      ['a bare URL', 'See https://example.com/a?b=1.', 'See a link.'],
      ['a URL in parentheses', 'Docs (https://example.com/x) help.', 'Docs (a link) help.'],
      ['an autolink', 'See <https://example.com>.', 'See a link.'],
      ['a www address', 'Go to www.example.com now.', 'Go to a link now.'],
      ['a URL in code', 'Fetch `https://example.com/api`.', 'Fetch a link.'],
      ['images are dropped', 'Before ![screenshot](shot.png) after.', 'Before after.'],
      ['HTML tags are dropped', 'A <b>bold</b> move<br>here.', 'A bold move here.'],
      ['HTML comments are dropped', 'Keep <!-- hidden --> this.', 'Keep this.'],
      ['entities are decoded', 'Tom &amp; Jerry &lt;3', 'Tom and Jerry <3.'],
    ])('%s', (_name, input, expected) => {
      expect(speakableReply(input)).toBe(expected);
    });
  });

  describe('headings, emphasis and quotes', () => {
    it.each([
      ['an ATX heading ends with a full stop', '## Summary\n\nDone.', 'Summary. Done.'],
      ['closing hashes are dropped', '### Summary ###\nDone.', 'Summary. Done.'],
      ['a heading colon becomes a full stop', '## Changes:\n\n- One', 'Changes. One.'],
      ['a setext heading', 'Summary\n=======\n\nDone.', 'Summary. Done.'],
      ['a thematic break is silent', 'One.\n\n---\n\nTwo.', 'One. Two.'],
      [
        'bold, italic and strike marks',
        'A **bold**, *italic*, _quiet_ and ~~old~~ word.',
        'A bold, italic, quiet and old word.',
      ],
      ['escaped marks', 'Use \\*stars\\* here.', 'Use stars here.'],
      ['a blockquote', '> **Note:** be careful', 'Note: be careful.'],
      ['a nested blockquote', '> > deep', 'deep.'],
      ['hashes before numbers', 'Fixes #42.', 'Fixes 42.'],
    ])('%s', (_name, input, expected) => {
      expect(speakableReply(input)).toBe(expected);
    });
  });

  describe('lists', () => {
    it.each([
      [
        'bullets become sentences',
        '- Added X\n- Fixed Y!\n* Removed Z\n+ Kept W',
        'Added X. Fixed Y! Removed Z. Kept W.',
      ],
      ['numbered items', '1. First\n2. Second\n3) Third', 'First. Second. Third.'],
      ['a continued item joins its line', '1. First\n   continued here', 'First continued here.'],
      ['task list checkboxes are dropped', '- [x] Ran tests\n- [ ] Ship it', 'Ran tests. Ship it.'],
      ['an intro colon leads into the list', 'Changes:\n\n- One\n- Two', 'Changes: One. Two.'],
      ['nested items', '- Parent\n  - Child', 'Parent. Child.'],
      ['an item ending with a semicolon', '- One;\n- Two,', 'One. Two.'],
    ])('%s', (_name, input, expected) => {
      expect(speakableReply(input)).toBe(expected);
    });
  });

  describe('symbols', () => {
    it.each([
      ['arrows say "to"', 'Moved a -> b, c → d and e => f.', 'Moved a to b, c to d and e to f.'],
      ['ampersands say "and"', 'Build & test.', 'Build and test.'],
      ['emoji are dropped', '✅ Tests pass 🎉👍🏽', 'Tests pass.'],
      ['an emoji-only line is dropped', 'Done.\n\n🚀', 'Done.'],
      ['stray marks are dropped', 'A | B ~ C ^ D \\ E', 'A B C D E.'],
      ['whitespace collapses', 'Lots   of\tspace .', 'Lots of space.'],
      ['empty parentheses left behind are dropped', 'See (![shot](x.png)) here.', 'See here.'],
    ])('%s', (_name, input, expected) => {
      expect(speakableReply(input)).toBe(expected);
    });
  });

  describe('flattened terminal replies', () => {
    it.each([
      [
        'an inline fence',
        "Here's the fix: ```ts const a = 1; ``` Then run tests.",
        `Here's the fix: ${CODE} Then run tests.`,
      ],
      [
        'an unclosed inline fence cut off by the clip',
        "Here's the fix: ```ts const a = 1; const b…",
        `Here's the fix: ${CODE} ${REST}`,
      ],
      [
        'inline list after a colon',
        'Changes: - Added X - Fixed Y 1. Ran tests',
        'Changes: Added X. Fixed Y. Ran tests.',
      ],
      ['inline list after a sentence end', 'Done. * One * Two', 'Done. One. Two.'],
      ['a list at the very start', '- One - Two', 'One. Two.'],
      [
        'hyphenated prose and minus signs stay',
        'A well-known trick - it worked. 5 - 3 is 2.',
        'A well-known trick - it worked. 5 - 3 is 2.',
      ],
      [
        'a version number is not a list item',
        'Bumped to version 2. Then released.',
        'Bumped to version 2. Then released.',
      ],
      ['a heading before a sentence', '## Summary Did X. More here.', 'Summary. Did X. More here.'],
      [
        'a heading before lowercase prose',
        '## Testing All tests pass.',
        'Testing. All tests pass.',
      ],
      [
        'a two-word heading',
        '## Next steps You should run `npm run check`.',
        'Next steps. You should run npm run check.',
      ],
      [
        'a heading with connectors',
        '## Fix for the crash The crash came from ui.ts.',
        'Fix for the crash. The crash came from ui.ts.',
      ],
      [
        'a heading before a list',
        '## What changed - Added the hook - Fixed a bug',
        'What changed. Added the hook. Fixed a bug.',
      ],
      ['a heading with a colon', '## Summary: did the thing', 'Summary. did the thing.'],
      [
        'several headings',
        'Intro. ## Testing All pass. ## Notes None.',
        'Intro. Testing. All pass. Notes. None.',
      ],
      ['a lone title-case heading', 'Done. ## Voice Mode', 'Done. Voice Mode.'],
      ['C# is not a heading', 'Written in C# mostly.', 'Written in C mostly.'],
      [
        'an inline table',
        'Results: | Test | Status | |---|---| | unit | pass | | lint | pass | Then I committed.',
        `Results: ${TABLE} Then I committed.`,
      ],
      [
        'a clipped reply drops its unfinished sentence',
        'I changed things. Then I ran the tests and they…',
        `I changed things. ${REST}`,
      ],
      [
        'a clipped single sentence keeps its ellipsis',
        'I changed the store and…',
        `I changed the store and… ${REST}`,
      ],
      [
        'a clipped reply ending on a whole sentence',
        'All done. Tests pass.…',
        `All done. Tests pass. ${REST}`,
      ],
    ])('%s', (_name, input, expected) => {
      expect(speakableReply(input)).toBe(expected);
    });

    it('treats a trailing ellipsis in a multi-line chat reply as prose', () => {
      expect(speakableReply('Thinking.\n\nLet me check…')).toBe('Thinking. Let me check…');
    });
  });

  describe('length cap', () => {
    const sentence = 'This sentence is exactly forty chars ok.';

    it('leaves a reply within the cap alone', () => {
      expect(speakableReply(sentence, { maxChars: 40 })).toBe(sentence);
    });

    it('keeps whole sentences and notes the rest', () => {
      const text = Array.from({ length: 5 }, () => sentence).join(' ');
      const spoken = speakableReply(text, { maxChars: 110 });
      expect(spoken).toBe(`${sentence} ${sentence} ${REST}`);
      expect(spoken.length).toBeLessThanOrEqual(110);
    });

    it('defaults to 700 characters', () => {
      const text = Array.from({ length: 40 }, () => sentence).join(' ');
      const spoken = speakableReply(text);
      expect(spoken.length).toBeLessThanOrEqual(700);
      expect(spoken.endsWith(`ok. ${REST}`)).toBe(true);
    });

    it('cuts an overlong first sentence at a word boundary', () => {
      const text = `Start ${'word '.repeat(100)}end.`;
      const spoken = speakableReply(text, { maxChars: 60 });
      expect(spoken).toMatch(/^Start( word)+… The rest is on screen\.$/);
      expect(spoken.length).toBeLessThanOrEqual(60);
    });

    it('never cuts mid-sentence when a later sentence is too long', () => {
      const spoken = speakableReply(`Short one. ${'long '.repeat(50)}end.`, { maxChars: 80 });
      expect(spoken).toBe(`Short one. ${REST}`);
    });
  });
});

describe('speakableChunks', () => {
  it.each([
    ['one sentence per chunk', 'One. Two? Three!', 1000, ['One.', 'Two?', 'Three!']],
    ['no empty chunks', '  ', 1000, []],
    ['whitespace is collapsed', 'One.\n\n Two.', 1000, ['One.', 'Two.']],
    ['a long sentence splits between words', 'aa bb cc dd ee.', 6, ['aa bb', 'cc dd', 'ee.']],
    ['a word longer than the limit is sliced', 'abcdefgh.', 4, ['abcd', 'efgh', '.']],
  ])('%s', (_name, text, maxChars, expected) => {
    expect(speakableChunks(text, maxChars)).toEqual(expected);
  });

  it('keeps every chunk within the default request limit', () => {
    const text = `Short. ${'word '.repeat(600)}end.`;
    const chunks = speakableChunks(text);
    expect(chunks[0]).toBe('Short.');
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(1000);
    expect(chunks.join(' ')).toBe(text.trim().replace(/\s+/g, ' '));
  });
});

describe('needsInputLine', () => {
  it.each([
    [
      'a Bash command',
      { prompt: 'permission', toolName: 'Bash', detail: 'npm test', agentName: 'Claude' },
      'Claude needs your permission to run npm test.',
    ],
    [
      'the default subject',
      { prompt: 'permission', toolName: 'Bash', detail: 'npm test' },
      'The agent needs your permission to run npm test.',
    ],
    [
      'a blank agent name falls back',
      { prompt: 'permission', toolName: 'Bash', detail: 'ls', agentName: '  ' },
      'The agent needs your permission to run ls.',
    ],
    [
      'a command with paths and operators',
      { prompt: 'permission', toolName: 'Bash', detail: 'cat src/store/ui.ts && rm -rf dist' },
      'The agent needs your permission to run cat ui.ts and rm -rf dist.',
    ],
    [
      'a command ending in a full stop',
      { prompt: 'permission', toolName: 'Bash', detail: 'echo done.' },
      'The agent needs your permission to run echo done.',
    ],
    [
      'Bash without a command',
      { prompt: 'permission', toolName: 'Bash' },
      'The agent needs your permission to run a command.',
    ],
    [
      'an edit',
      {
        prompt: 'permission',
        toolName: 'Edit',
        detail: '/Users/me/project/src/store/ui.ts',
        agentName: 'Codex',
      },
      'Codex needs your permission to edit ui.ts.',
    ],
    [
      'a write',
      { prompt: 'permission', toolName: 'Write', detail: 'notes.md' },
      'The agent needs your permission to edit notes.md.',
    ],
    [
      'a multi-edit with a Windows path',
      { prompt: 'permission', toolName: 'MultiEdit', detail: 'C:\\repo\\src\\app.ts' },
      'The agent needs your permission to edit app.ts.',
    ],
    [
      'an edit without a file',
      { prompt: 'permission', toolName: 'Edit' },
      'The agent needs your permission to edit a file.',
    ],
    [
      'another tool',
      { prompt: 'permission', toolName: 'WebFetch', detail: 'https://x.y' },
      'The agent needs your permission to use WebFetch.',
    ],
    [
      'an MCP tool',
      { prompt: 'permission', toolName: 'mcp__github__create_issue' },
      'The agent needs your permission to use github create issue.',
    ],
    ['no tool', { prompt: 'permission' }, 'The agent needs your permission.'],
    [
      'a question',
      {
        prompt: 'question',
        detail: 'Should I also update `src/store/ui.ts`?',
        agentName: 'Claude',
      },
      'Claude asks: Should I also update ui.ts?',
    ],
    [
      'a question without an end mark',
      { prompt: 'question', detail: 'Which **branch** to use' },
      'The agent asks: Which branch to use.',
    ],
    [
      'a question without detail',
      { prompt: 'question', agentName: 'Codex' },
      'Codex has a question for you.',
    ],
    [
      'a question with only symbols',
      { prompt: 'question', detail: '🤔 ***' },
      'The agent has a question for you.',
    ],
  ] as const)('%s', (_name, input, expected) => {
    expect(needsInputLine(input)).toBe(expected);
  });

  it('clips a long command at a word boundary', () => {
    const detail = `git commit -m ${'word '.repeat(40)}`;
    const line = needsInputLine({ prompt: 'permission', toolName: 'Bash', detail });
    const command = line.replace(/^The agent needs your permission to run /, '').replace(/\.$/, '');
    expect(command.length).toBeLessThanOrEqual(80);
    expect(command).toMatch(/^git commit -m( word)+$/);
  });

  it('clips a long question at a word boundary', () => {
    const line = needsInputLine({
      prompt: 'question',
      detail: `Should I ${'really '.repeat(60)}do it?`,
    });
    expect(line).toMatch(/^The agent asks: Should I( really)+\.$/);
    expect(line.length).toBeLessThanOrEqual('The agent asks: '.length + 201);
  });
});
