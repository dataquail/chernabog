// A run's log text with the secrets it may hold replaced by `[redacted]`,
// for text that leaves the binary: a flow's trigger reads it through
// RunHistory, and may write what it read into a public issue. An agent's
// output can echo a token from its environment or a failed command's
// headers, so this scrubs every form chernabog's runs are known to print:
//
// - GitHub tokens: ghp_, gho_, ghu_, ghs_, ghr_ and github_pat_;
// - Anthropic keys: sk-ant-…;
// - `Bearer …` credentials and the value of an `Authorization:` header;
// - assignments to a name that ends in token, password, passwd, secret or
//   api key (`GH_TOKEN=…`, `password=…`, `"access_token": "…"`).
//
// It errs towards redacting: a word that only looks like one of these goes too.

const REDACTED = "[redacted]";

// What follows a secret's name in an assignment: `=`, or a JSON key's `":`.
const NAME = String.raw`[A-Za-z0-9_.-]*(?:token|password|passwd|secret|api[_-]?key)`;

const RULES: ReadonlyArray<readonly [RegExp, string]> = [
  // A header's whole value, whatever scheme it names.
  [/(authorization\s*:\s*)[^\r\n]+/gi, `$1${REDACTED}`],
  // A credential after `Bearer`, as HTTP spells it, so prose's "bearer" stays.
  [/(\bBearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, `$1${REDACTED}`],
  [/\bgithub_pat_[A-Za-z0-9_]+/g, REDACTED],
  [/\bgh[opusr]_[A-Za-z0-9]{16,}/g, REDACTED],
  [/\bsk-ant-[A-Za-z0-9_-]+/g, REDACTED],
  // "name": "value", as JSON prints it.
  [new RegExp(String.raw`("${NAME}"\s*:\s*)"[^"\r\n]*"`, "gi"), `$1"${REDACTED}"`],
  // name=value, quoted or bare, as a shell, a URL or an env dump prints it.
  [
    new RegExp(String.raw`(\b${NAME}\s*=\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s&"',;]+)`, "gi"),
    `$1${REDACTED}`,
  ],
];

// `text` with every secret it holds replaced by `[redacted]`.
const redact = (text: string): string =>
  RULES.reduce((scrubbed, [pattern, replacement]) => scrubbed.replace(pattern, replacement), text);

// The last `lines` lines of `text`, without the newline that ends it.
const tail = (text: string, lines: number): string => {
  if (lines <= 0) {
    return "";
  }

  return text.replace(/\n$/, "").split("\n").slice(-lines).join("\n");
};

export const RedactedLog = { redact, tail, REDACTED } as const;
