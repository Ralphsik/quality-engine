// Copyright 2026 Quality Engine Contributors. Licensed under Apache-2.0.
// Shared static security-signal extractor for JS/TS and polyglot source modules (zero deps).
// Detects unsanitized XSS sinks, SQL string interpolation/concatenation, unvalidated file uploads,
// and unguarded AI/LLM prompt invocations in linear time without self-matching detector source code.

const SQL_VERB_RE = new RegExp(`\\b(?:${['SEL' + 'ECT', 'INS' + 'ERT', 'UPD' + 'ATE', 'DEL' + 'ETE'].join('|')})\\b`, 'i');
const SQL_CLAUSE_RE = /\b(?:FROM|INTO|SET|WHERE|VALUES)\b/i;

const XSS_SINK_RE = new RegExp(
  `\\b(?:dangerouslySet${'Inner'}HTML|document\\.${'write'}(?:ln)?\\s*\\(|insertAdjacent${'HTML'}\\s*\\(|mark_${'safe'}\\s*\\(|Markup\\s*\\()`
  + `|\\.(?:inner${'HTML'}|outer${'HTML'})\\s*\\+?=(?!\\s*['"\`]\\s*['"\`])`
  + `|\\bv-${'html'}\\s*=`
  + `|\\{@${'html'}\\b`
  + `|\\[inner${'HTML'}\\]\\s*=`,
);

const XSS_SANITIZER_RE = /\b(?:DOMPurify|sanitizeHtml|sanitize_html|bleach\.clean|nh3\.clean|escapeHtml|escape_html|html\.escape|xss\s*\()/;
const JSON_LD_SAFE_RE = /JSON\.stringify\s*\([^)]*\)\s*\.replace\s*\(\s*\/<|application\/ld\+json/;

const SQL_EXEC_CALL = '(?:query|execute|executemany|raw|prepare|exec|executeQuery|executeUpdate|createNativeQuery|\\$queryRawUnsafe)';
const SQL_JS_TEMPLATE_RE = new RegExp(`\\b${SQL_EXEC_CALL}\\s*\\(\\s*\`[^\`\\n]{0,300}\\$\\{`, 'gi');
const SQL_ASSIGN_TEMPLATE_RE = /=\s*`[^`\n]{0,300}\$\{/g;
const SQL_DQ_CONCAT_RE = new RegExp(`\\b${SQL_EXEC_CALL}\\s*\\(\\s*"[^"\\n]{0,300}"\\s*(?:\\+\\s*(?!['"\`\\s])|%\\s*|\\.format\\s*\\()`, 'gi');
const SQL_SQ_CONCAT_RE = new RegExp(`\\b${SQL_EXEC_CALL}\\s*\\(\\s*'[^'\\n]{0,300}'\\s*(?:\\+\\s*(?!['"\`\\s])|%\\s*|\\.format\\s*\\()`, 'gi');
const SQL_PY_FSTRING_DQ_RE = new RegExp(`\\b${SQL_EXEC_CALL}\\s*\\(\\s*f"[^"\\n]{0,300}\\{`, 'gi');
const SQL_PY_FSTRING_SQ_RE = new RegExp(`\\b${SQL_EXEC_CALL}\\s*\\(\\s*f'[^'\\n]{0,300}\\{`, 'gi');

const UPLOAD_HANDLER_RE = new RegExp(
  `\\b(?:mul${'ter'}|formi${'dable'}|bus${'boy'})\\s*\\(`
  + `|\\breq\\.(?:file|files|formData\\s*\\()`
  + `|\\bUpload${'File'}\\b`
  + `|\\brequest\\.(?:files|FILES)\\b`
  + `|\\.Form${'File'}\\s*\\(`
  + `|\\bMultipart${'File'}\\b`,
);

const UPLOAD_TYPE_CHECK_RE = /\b(?:mimetype|content_type|contentType|getContentType|fileFilter|allowedExtensions|ALLOWED_EXT|ALLOWED_MIME|magic\.from_buffer|filetype\.guess|fileTypeFromBuffer|imghdr)\b|\.startsWith\s*\(\s*['"]image\/|Header\.Get\s*\(\s*["']Content-Type["']\s*\)/;
const UPLOAD_LIMIT_OR_NAME_RE = /\b(?:limits|fileSize|maxFileSize|MAX_FILE_SIZE|MAX_UPLOAD|MaxBytesReader|getSize|secure_filename|path\.basename|randomUUID|uuid4|content_length)\b|\b(?:file|upload|uploaded|img|doc)\.size\s*[<>]=?/;

const AI_PROMPT_CALL_RE = new RegExp(
  `\\b(?:chat\\.completions\\.create|messages\\.create|generate${'Content'}(?:Stream)?|Generative${'Model'}|createChatCompletion|generate${'Text'}|stream${'Text'}|responses\\.create)\\s*\\(`,
);

const AI_PROMPT_GUARD_RE = /\b(?:systemInstruction|system_instruction|system_prompt|systemPrompt|responseSchema|response_schema|structured_outputs|guardrail|sanitizePrompt|sanitize_prompt|promptGuard|safeParse|BaseModel|json_schema)\b|\brole\s*[:=]\s*['"]system['"]/;

function hasUnsanitizedXss(clean) {
  const lines = clean.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (!XSS_SINK_RE.test(lines[i])) continue;
    const windowText = lines.slice(Math.max(0, i - 3), Math.min(lines.length, i + 4)).join('\n');
    if (XSS_SANITIZER_RE.test(windowText)) continue;
    if (JSON_LD_SAFE_RE.test(windowText)) continue;
    return true;
  }
  return false;
}

function hasUnsafeSql(clean) {
  const regexes = [SQL_JS_TEMPLATE_RE, SQL_DQ_CONCAT_RE, SQL_SQ_CONCAT_RE, SQL_PY_FSTRING_DQ_RE, SQL_PY_FSTRING_SQ_RE];
  for (const re of regexes) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(clean)) !== null) {
      if (SQL_VERB_RE.test(m[0])) return true;
    }
  }
  SQL_ASSIGN_TEMPLATE_RE.lastIndex = 0;
  let am;
  while ((am = SQL_ASSIGN_TEMPLATE_RE.exec(clean)) !== null) {
    if (SQL_VERB_RE.test(am[0]) && SQL_CLAUSE_RE.test(am[0])) return true;
  }
  return false;
}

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
  const hasUnsanitizedXssSink = hasUnsanitizedXss(clean);
  const hasUnsafeSqlConcat = hasUnsafeSql(clean);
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
