// Copyright 2026 Quality Engine Contributors. Licensed under Apache-2.0.
// Shared static security-signal extractor for JS/TS and polyglot source modules (zero deps).
// Detects unsanitized XSS sinks, SQL string interpolation/concatenation, unvalidated file uploads,
// and unguarded AI/LLM prompt invocations without self-matching detector source code.

const SQL_VERBS = ['SEL' + 'ECT', 'INS' + 'ERT', 'UPD' + 'ATE', 'DEL' + 'ETE'].join('|');

const XSS_SINK_RE = new RegExp(
  `\\b(?:dangerouslySet${'Inner'}HTML|document\\.${'write'}(?:ln)?\\s*\\(|mark_${'safe'}\\s*\\(|Markup\\s*\\()`
  + `|\\.(?:inner${'HTML'}|outer${'HTML'})\\s*\\+?=(?!\\s*['"\`]\\s*['"\`])`
  + `|\\bv-${'html'}\\s*=`,
);

const XSS_SANITIZER_RE = /\b(?:DOMPurify|sanitizeHtml|sanitize_html|bleach\.clean|nh3\.clean|escapeHtml|escape_html|html\.escape|xss\s*\()/;

const SQL_JS_TEMPLATE_RE = new RegExp(`\\b(?:query|execute|raw|prepare|exec)\\s*\\(\\s*\`[^\`]*\\b(?:${SQL_VERBS})\\b[^\`]*\\$\\{`, 'i');
const SQL_CONCAT_RE = new RegExp(`\\b(?:query|execute|executemany|raw|prepare|exec|executeQuery|executeUpdate|createNativeQuery)\\s*\\(\\s*['"][^'"]*\\b(?:${SQL_VERBS})\\b[^'"]*['"]\\s*(?:\\+|%|\\.format\\s*\\()`, 'i');
const SQL_PY_FSTRING_RE = new RegExp(`\\b(?:execute|executemany|raw)\\s*\\(\\s*f['"]{1,3}[^'"]*\\b(?:${SQL_VERBS})\\b[^'"]*\\{`, 'i');

const UPLOAD_HANDLER_RE = new RegExp(
  `\\b(?:mul${'ter'}|formi${'dable'}|bus${'boy'})\\s*\\(`
  + `|\\breq\\.(?:file|files)\\b`
  + `|\\bUpload${'File'}\\b`
  + `|\\brequest\\.files\\b`
  + `|\\.Form${'File'}\\s*\\(`
  + `|\\bMultipart${'File'}\\b`,
);

const UPLOAD_TYPE_CHECK_RE = /\b(?:mimetype|content_type|contentType|fileFilter|allowedExtensions|ALLOWED_EXT|ALLOWED_MIME|magic\.from_buffer|filetype\.guess|fileTypeFromBuffer|imghdr)\b|\.startsWith\s*\(\s*['"]image\//;
const UPLOAD_LIMIT_OR_NAME_RE = /\b(?:limits|fileSize|maxFileSize|MAX_FILE_SIZE|MAX_UPLOAD|secure_filename|path\.basename|randomUUID|uuid4|content_length)\b|\bsize\s*[<>]=?/;

const AI_PROMPT_CALL_RE = new RegExp(
  `\\b(?:chat\\.completions\\.create|messages\\.create|generate${'Content'}(?:Stream)?|Generative${'Model'}|createChatCompletion|generate${'Text'}|stream${'Text'}|responses\\.create)\\s*\\(`,
);

const AI_PROMPT_GUARD_RE = /\b(?:systemInstruction|system_instruction|system_prompt|systemPrompt|responseSchema|response_schema|structured_outputs|guardrail|sanitizePrompt|sanitize_prompt|promptGuard|safeParse|BaseModel|json_schema)\b|\brole\s*[:=]\s*['"]system['"]/;

export function extractSecuritySignals(rel, clean, isTest = false) {
  if (isTest || !clean) {
    return {
      hasUnsanitizedXssSink: false,
      hasUnsafeSqlConcat: false,
      isFileUploadHandler: false,
      hasUploadValidation: true,
      isAiPromptModule: false,
      hasPromptBoundaryGuard: true,
    };
  }
  const hasUnsanitizedXssSink = XSS_SINK_RE.test(clean) && !XSS_SANITIZER_RE.test(clean);
  const hasUnsafeSqlConcat = SQL_JS_TEMPLATE_RE.test(clean) || SQL_CONCAT_RE.test(clean) || SQL_PY_FSTRING_RE.test(clean);
  const isFileUploadHandler = UPLOAD_HANDLER_RE.test(clean);
  const hasUploadValidation = !isFileUploadHandler || (UPLOAD_TYPE_CHECK_RE.test(clean) && UPLOAD_LIMIT_OR_NAME_RE.test(clean));
  const isAiPromptModule = AI_PROMPT_CALL_RE.test(clean);
  const hasPromptBoundaryGuard = !isAiPromptModule || AI_PROMPT_GUARD_RE.test(clean);
  return {
    hasUnsanitizedXssSink,
    hasUnsafeSqlConcat,
    isFileUploadHandler,
    hasUploadValidation,
    isAiPromptModule,
    hasPromptBoundaryGuard,
  };
}
