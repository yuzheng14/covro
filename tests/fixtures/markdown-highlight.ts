export const codeSamples = [
  {
    language: 'JS',
    source: 'const message = "Hello, Covro 👋";\nconsole.log(message);\n',
  },
  {
    language: 'json',
    source: '{\n  "enabled": true,\n  "retries": 3\n}\n',
  },
  {
    language: 'ts',
    source:
      'type Task = { id: number; ready: boolean };\nconst task: Task = { id: 42, ready: true };\n',
  },
  {
    language: 'py',
    source:
      'def greet(name: str):\n\t# Keep the tab and the blank line.\n\treturn f"你好, {name}!"\n\n',
  },
  {
    language: 'shell',
    source: '# Run the checks\nif [ "$CI" = true ]; then\n  printf "%s\\n" "Running tests"\nfi\n',
  },
  { language: '', source: '  No language marker\n\tIndentation stays intact.\n' },
  { language: 'constructor', source: 'const unsupported = "plain text";\n' },
] as const;

const fence = ({ language, source }: (typeof codeSamples)[number]) =>
  `\`\`\`${language}\n${source}\`\`\``;

export const highlightDocument = `# Syntax examples\n\n${codeSamples.map(fence).join('\n\n')}\n`;

const [js, json, ...remaining] = codeSamples;
const partialJson = '{\n  "enabled": tr';
export const highlightChunks = [
  '## Syntax examples\n\n[Open examples.md](docs/examples.md)\n\n' + fence(js) + '\n\n```js',
  `on\n${partialJson}`,
  json.source.slice(partialJson.length) + '```',
  '\n\n' + remaining.map(fence).join('\n\n'),
];
